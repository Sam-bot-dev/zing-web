import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Matchmaker } from '../src/matchmaker.mjs';
import { RoomRegistry } from '../src/rooms.mjs';
import { TokenBucketLimiter } from '../src/rateLimiter.mjs';
import { createTurnCredentials } from '../src/turnAuth.mjs';
import { signSfuRoomToken } from '../src/sfuToken.mjs';

test('Matchmaker pairs overlapping interest tags before random fallback', () => {
  const mm = new Matchmaker();
  const r1 = mm.enqueueOrMatch({ id: 'u1', mode: 'video', tags: ['Anime', 'Music'] });
  assert.equal(r1.matched, false);
  const r2 = mm.enqueueOrMatch({ id: 'u2', mode: 'video', tags: ['coding'] });
  // No tag overlap -> falls back to FIFO random match with u1
  assert.equal(r2.matched, true);
  assert.deepEqual(r2.pair, ['u2', 'u1']);

  // With allowRandomFallback: false, both wait strictly for a shared interest tag
  mm.enqueueOrMatch({ id: 'a', mode: 'video', tags: ['chess'], allowRandomFallback: false });
  mm.enqueueOrMatch({ id: 'b', mode: 'video', tags: ['lofi', 'study'], allowRandomFallback: false });
  const r3 = mm.enqueueOrMatch({ id: 'c', mode: 'video', tags: ['STUDY'] });
  assert.equal(r3.matched, true);
  assert.deepEqual(r3.pair, ['c', 'b']);
  assert.deepEqual(r3.sharedTags, ['study']);
});

test('Matchmaker respects mutual blocklists and stale eviction', () => {
  const mm = new Matchmaker({ staleMs: 1000 });
  mm.enqueueOrMatch({ id: 'u1', mode: 'text', tags: ['coffee'] }, 0);
  const blocked = mm.enqueueOrMatch({ id: 'u2', mode: 'text', tags: ['coffee'], blockedIds: ['u1'] }, 100);
  assert.equal(blocked.matched, false);

  const evicted = mm.prune(2000);
  assert.equal(evicted, 2);
  assert.equal(mm.stats().waitingTotal, 0);
});

test('RoomRegistry enforces strict host permissions, kick, allowBack, and failover', () => {
  const rr = new RoomRegistry({ maxParticipants: 10 });
  const j1 = rr.join({ roomId: 'zing-1234', userId: 'host', name: 'Sammy', mode: 'music' });
  assert.equal(j1.role, 'host');

  const j2 = rr.join({ roomId: 'ZING-1234', userId: 'g1', name: 'Maya', mode: 'music' });
  assert.equal(j2.role, 'guest');

  // Guest cannot kick or toggle Open Jam stage
  assert.equal(rr.kick('ZING-1234', 'g1', 'host').error, 'FORBIDDEN');
  assert.equal(rr.setStage('ZING-1234', 'g1', true).error, 'FORBIDDEN');

  // Host can toggle Open Jam & remove guest
  assert.equal(rr.setStage('ZING-1234', 'host', true).music.openJam, true);
  assert.equal(rr.kick('ZING-1234', 'host', 'g1').ok, true);
  assert.equal(rr.join({ roomId: 'ZING-1234', userId: 'g1', name: 'Maya' }).error, 'REMOVED_BY_HOST');

  // Host can allow guest back in
  assert.equal(rr.allowBack('ZING-1234', 'host', 'g1').ok, true);
  assert.equal(rr.join({ roomId: 'ZING-1234', userId: 'g1', name: 'Maya' }).ok, true);

  // When host leaves, ownership transfers cleanly
  const left = rr.leave('ZING-1234', 'host');
  assert.equal(left.newHostId, 'g1');
});

test('TokenBucketLimiter blocks bursts and refills smoothly', () => {
  const lim = new TokenBucketLimiter({ capacity: 3, refillPerSec: 1, maxKeys: 10 });
  assert.equal(lim.consume('ip1', 1, 0).allowed, true);
  assert.equal(lim.consume('ip1', 1, 0).allowed, true);
  assert.equal(lim.consume('ip1', 1, 0).allowed, true);
  assert.equal(lim.consume('ip1', 1, 0).allowed, false);
  // After 1 second, 1 token has refilled
  assert.equal(lim.consume('ip1', 1, 1000).allowed, true);
});

test('createTurnCredentials signs ephemeral coturn HMAC-SHA1 credentials', () => {
  const res = createTurnCredentials({
    userId: 'sammy',
    secret: 'top-secret',
    urls: ['stun:stun.l.google.com:19302', 'turn:turn.example.com:3478'],
    ttlSeconds: 600,
    nowSec: 1000
  });
  assert.equal(res.relayEnabled, true);
  const turn = res.iceServers.find(s => Array.isArray(s.urls));
  assert.equal(turn.username, '1600:sammy');
  const expected = crypto.createHmac('sha1', 'top-secret').update('1600:sammy').digest('base64');
  assert.equal(turn.credential, expected);
});

test('signSfuRoomToken produces a verifiable HS256 LiveKit-compatible JWT', () => {
  const token = signSfuRoomToken({
    apiKey: 'APIkey123',
    apiSecret: 'secret456',
    identity: 'u_1',
    room: 'ZING-9999',
    name: 'Sammy',
    canPublish: true,
    nowSec: 1000
  });
  const [h, p, s] = token.split('.');
  const expected = crypto.createHmac('sha256', 'secret456').update(`${h}.${p}`).digest('base64url');
  assert.equal(s, expected);
  const payload = JSON.parse(Buffer.from(p, 'base64url').toString());
  assert.equal(payload.iss, 'APIkey123');
  assert.equal(payload.video.room, 'ZING-9999');
  assert.equal(payload.video.roomJoin, true);
});
