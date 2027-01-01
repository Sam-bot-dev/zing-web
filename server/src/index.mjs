import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';
import { Matchmaker } from './matchmaker.mjs';
import { RoomRegistry } from './rooms.mjs';
import { TokenBucketLimiter } from './rateLimiter.mjs';
import { createEventBus } from './bus.mjs';
import { createTurnCredentials } from './turnAuth.mjs';
import { signSfuRoomToken } from './sfuToken.mjs';

const PORT = Number(process.env.PORT || 8080);
const NODE_ID = process.env.NODE_ID || `node-${crypto.randomBytes(3).toString('hex')}`;
const REDIS_URL = process.env.REDIS_URL || '';
const TURN_SECRET = process.env.TURN_SECRET || '';
const TURN_URLS = (process.env.TURN_URLS || 'stun:stun.l.google.com:19302,stun:stun.cloudflare.com:3478')
  .split(',').map(s => s.trim()).filter(Boolean);
const LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY || '';
const LIVEKIT_API_SECRET = process.env.LIVEKIT_API_SECRET || '';
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '*').split(',').map(s => s.trim());
const MAX_PAYLOAD_BYTES = 16 * 1024;

const bus = await createEventBus(REDIS_URL);
const matchmaker = new Matchmaker();
const rooms = new RoomRegistry({ maxParticipants: Number(process.env.MAX_ROOM_SIZE || 200) });
const msgLimiter = new TokenBucketLimiter({ capacity: 30, refillPerSec: 15 });
const connLimiter = new TokenBucketLimiter({ capacity: 12, refillPerSec: 2 });

/** @type {Map<string, import('ws').WebSocket>} local sockets on this node only */
const localSockets = new Map();
/** @type {Map<string, { id: string, name: string, roomId: string | null, ip: string, alive: boolean }>} */
const sessions = new Map();

let totalMatches = 0;
let totalMessages = 0;
let draining = false;

function json(res, status, data) {
  const origin = res.req?.headers?.origin || '';
  const allow = ALLOWED_ORIGINS.includes('*') ? '*' : (ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0]);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': allow,
    'access-control-allow-headers': 'content-type',
    'cache-control': 'no-store'
  });
  res.end(JSON.stringify(data));
}

function log(level, msg, extra = {}) {
  console.log(JSON.stringify({ ts: new Date().toISOString(), level, node: NODE_ID, msg, ...extra }));
}

function sendLocal(userId, payload) {
  const ws = localSockets.get(userId);
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
    return true;
  }
  return false;
}

/** Publish a room event across ALL signaling nodes (via Redis Pub/Sub or local memory). */
async function emitToRoom(roomId, payload, excludeUserId = null) {
  await bus.publish(`room:${roomId}`, { origin: NODE_ID, roomId, excludeUserId, payload });
}

/** Deliver directly to a user regardless of which signaling node holds their socket. */
async function emitToUser(targetId, payload) {
  if (!sendLocal(targetId, payload)) {
    await bus.publish('user:direct', { origin: NODE_ID, targetId, payload });
  }
}

await bus.subscribe('user:direct', msg => {
  if (!msg || msg.origin === NODE_ID) return;
  sendLocal(msg.targetId, msg.payload);
});

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type'
    });
    return res.end();
  }

  if (url.pathname === '/healthz') {
    return json(res, 200, { ok: true, node: NODE_ID, bus: bus.mode });
  }
  if (url.pathname === '/readyz') {
    return json(res, draining ? 503 : 200, { ready: !draining, node: NODE_ID });
  }
  if (url.pathname === '/metrics') {
    const mm = matchmaker.stats();
    const rs = rooms.stats();
    const mem = process.memoryUsage();
    const body = [
      '# TYPE zing_connections_active gauge',
      `zing_connections_active{node="${NODE_ID}"} ${localSockets.size}`,
      '# TYPE zing_rooms_active gauge',
      `zing_rooms_active{node="${NODE_ID}"} ${rs.activeRooms}`,
      '# TYPE zing_room_participants gauge',
      `zing_room_participants{node="${NODE_ID}"} ${rs.totalParticipants}`,
      '# TYPE zing_match_queue_waiting gauge',
      `zing_match_queue_waiting{node="${NODE_ID}"} ${mm.waitingTotal}`,
      '# TYPE zing_matches_total counter',
      `zing_matches_total{node="${NODE_ID}"} ${totalMatches}`,
      '# TYPE zing_messages_total counter',
      `zing_messages_total{node="${NODE_ID}"} ${totalMessages}`,
      '# TYPE zing_heap_used_bytes gauge',
      `zing_heap_used_bytes{node="${NODE_ID}"} ${mem.heapUsed}`
    ].join('\n') + '\n';
    res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' });
    return res.end(body);
  }
  if (url.pathname === '/api/turn') {
    const userId = url.searchParams.get('userId') || `u-${crypto.randomBytes(4).toString('hex')}`;
    return json(res, 200, createTurnCredentials({ userId, secret: TURN_SECRET, urls: TURN_URLS }));
  }
  if (url.pathname === '/api/sfu-token') {
    if (!LIVEKIT_API_KEY || !LIVEKIT_API_SECRET) {
      return json(res, 501, { error: 'SFU not configured — set LIVEKIT_API_KEY and LIVEKIT_API_SECRET' });
    }
    const room = (url.searchParams.get('room') || '').trim().toUpperCase();
    const identity = (url.searchParams.get('identity') || '').trim();
    const name = (url.searchParams.get('name') || identity).trim().slice(0, 32);
    const canPublish = url.searchParams.get('publish') !== '0';
    if (!room || !identity) return json(res, 400, { error: 'room and identity are required' });
    const token = signSfuRoomToken({
      apiKey: LIVEKIT_API_KEY,
      apiSecret: LIVEKIT_API_SECRET,
      identity,
      room,
      name,
      canPublish
    });
    return json(res, 200, { token, room, identity });
  }

  return json(res, 404, { error: 'Not found' });
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_PAYLOAD_BYTES });
const roomUnsubs = new Map();

async function ensureRoomSubscription(roomId) {
  if (roomUnsubs.has(roomId)) return;
  const unsub = await bus.subscribe(`room:${roomId}`, msg => {
    const room = rooms.rooms.get(roomId);
    if (!room) return;
    for (const participantId of room.participants.keys()) {
      if (participantId !== msg.excludeUserId) {
        sendLocal(participantId, msg.payload);
      }
    }
  });
  roomUnsubs.set(roomId, unsub);
}

async function cleanupUser(userId) {
  const session = sessions.get(userId);
  sessions.delete(userId);
  localSockets.delete(userId);
  matchmaker.dequeue(userId);

  if (session?.roomId) {
    const res = rooms.leave(session.roomId, userId);
    if (res.ok) {
      await emitToRoom(session.roomId, {
        type: 'room:left',
        roomId: session.roomId,
        userId,
        newHostId: res.newHostId
      }, userId);
      if (res.closed && roomUnsubs.has(session.roomId)) {
        const unsub = roomUnsubs.get(session.roomId);
        roomUnsubs.delete(session.roomId);
        await unsub?.();
      }
    }
  }
}

wss.on('connection', (ws, req) => {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();
  if (!connLimiter.consume(ip).allowed) {
    ws.close(1008, 'Rate limit exceeded');
    return;
  }
  if (draining) {
    ws.close(1012, 'Server restarting');
    return;
  }

  const userId = `u_${crypto.randomBytes(8).toString('hex')}`;
  localSockets.set(userId, ws);
  sessions.set(userId, { id: userId, name: 'Guest', roomId: null, ip, alive: true });
  sendLocal(userId, { type: 'welcome', userId, node: NODE_ID, bus: bus.mode });

  ws.on('pong', () => {
    const s = sessions.get(userId);
    if (s) s.alive = true;
  });

  ws.on('message', async raw => {
    totalMessages += 1;
    if (!msgLimiter.consume(userId).allowed) {
      sendLocal(userId, { type: 'error', code: 'RATE_LIMITED' });
      return;
    }

    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    const session = sessions.get(userId);
    if (!session || !msg || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'match:join': {
        const res = matchmaker.enqueueOrMatch({
          id: userId,
          mode: msg.mode || 'video',
          tags: Array.isArray(msg.tags) ? msg.tags : [],
          blockedIds: Array.isArray(msg.blockedIds) ? msg.blockedIds : []
        });
        if (res.matched) {
          totalMatches += 1;
          const roomId = `M-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
          const [a, b] = res.pair;
          await Promise.all([
            emitToUser(a, { type: 'match:found', roomId, peerId: b, sharedTags: res.sharedTags, mode: res.mode, initiator: true }),
            emitToUser(b, { type: 'match:found', roomId, peerId: a, sharedTags: res.sharedTags, mode: res.mode, initiator: false })
          ]);
        } else {
          sendLocal(userId, { type: 'match:queued', position: res.position });
        }
        break;
      }

      case 'match:cancel':
        matchmaker.dequeue(userId);
        sendLocal(userId, { type: 'match:cancelled' });
        break;

      case 'room:join': {
        if (session.roomId) await cleanupUser(userId).catch(() => {});
        const roomId = String(msg.roomId || '').trim().toUpperCase();
        session.name = String(msg.name || 'Guest').slice(0, 32);
        const joined = rooms.join({ roomId, userId, name: session.name, mode: msg.mode || 'call' });
        if (!joined.ok) {
          sendLocal(userId, { type: 'error', code: joined.error });
          return;
        }
        session.roomId = roomId;
        await ensureRoomSubscription(roomId);
        sendLocal(userId, { type: 'room:joined', role: joined.role, room: joined.room });
        await emitToRoom(roomId, {
          type: 'room:peer_joined',
          roomId,
          user: { id: userId, name: session.name, role: joined.role }
        }, userId);
        break;
      }

      case 'room:leave':
        if (session.roomId) {
          const rid = session.roomId;
          session.roomId = null;
          const left = rooms.leave(rid, userId);
          if (left.ok) {
            await emitToRoom(rid, { type: 'room:left', roomId: rid, userId, newHostId: left.newHostId }, userId);
          }
        }
        break;

      case 'room:kick': {
        if (!session.roomId) return;
        const targetId = String(msg.targetId || '');
        const res = rooms.kick(session.roomId, userId, targetId);
        if (!res.ok) {
          sendLocal(userId, { type: 'error', code: res.error });
          return;
        }
        await emitToUser(targetId, { type: 'room:kicked', roomId: session.roomId });
        await emitToRoom(session.roomId, { type: 'room:left', roomId: session.roomId, userId: targetId }, userId);
        break;
      }

      case 'room:allow_back': {
        if (!session.roomId) return;
        const res = rooms.allowBack(session.roomId, userId, String(msg.targetId || ''));
        sendLocal(userId, res.ok ? { type: 'room:allowed_back', targetId: msg.targetId } : { type: 'error', code: res.error });
        break;
      }

      case 'room:stage': {
        if (!session.roomId) return;
        const res = rooms.setStage(session.roomId, userId, Boolean(msg.openJam));
        if (!res.ok) {
          sendLocal(userId, { type: 'error', code: res.error });
          return;
        }
        await emitToRoom(session.roomId, { type: 'room:stage', openJam: res.music.openJam });
        break;
      }

      case 'room:pomo': {
        if (!session.roomId) return;
        const res = rooms.updatePomo(session.roomId, msg.state || {});
        if (res.ok) await emitToRoom(session.roomId, { type: 'room:pomo', state: res.pomo }, userId);
        break;
      }

      case 'room:chat': {
        if (!session.roomId) return;
        const text = String(msg.text || '').trim().slice(0, 500);
        if (!text) return;
        await emitToRoom(session.roomId, { type: 'room:chat', userId, name: session.name, text, ts: Date.now() }, userId);
        break;
      }

      case 'signal': {
        const targetId = String(msg.targetId || '');
        if (!targetId) return;
        await emitToUser(targetId, { type: 'signal', fromId: userId, data: msg.data });
        break;
      }

      default:
        sendLocal(userId, { type: 'error', code: 'UNKNOWN_MESSAGE_TYPE' });
    }
  });

  ws.on('close', () => { cleanupUser(userId).catch(() => {}); });
  ws.on('error', () => { cleanupUser(userId).catch(() => {}); });
});

// Heartbeat sweep to terminate dead sockets & bound memory under high churn
const heartbeat = setInterval(() => {
  for (const [id, ws] of localSockets) {
    const s = sessions.get(id);
    if (!s || !s.alive) {
      ws.terminate();
      cleanupUser(id).catch(() => {});
      continue;
    }
    s.alive = false;
    ws.ping();
  }
  msgLimiter.prune();
  connLimiter.prune();
  matchmaker.prune();
  rooms.prune();
}, 30_000);
heartbeat.unref?.();

async function shutdown(sig) {
  if (draining) return;
  draining = true;
  log('info', `Received ${sig}, draining connections`);
  clearInterval(heartbeat);
  for (const ws of localSockets.values()) {
    try { ws.close(1012, 'Server draining'); } catch {}
  }
  wss.close();
  server.close(async () => {
    await bus.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref?.();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

server.listen(PORT, () => {
  log('info', 'Zing signaling server listening', { port: PORT, bus: bus.mode });
});
