import crypto from 'node:crypto';

function base64url(input) {
  return Buffer.from(input).toString('base64url');
}

/**
 * Signs a LiveKit-compatible HS256 SFU access token with zero external dependencies.
 * Allows switching Zing rooms from P2P mesh (<=6 people) to SFU (50-1000+ people) cleanly.
 *
 * @param {{ apiKey: string, apiSecret: string, identity: string, room: string, name?: string, canPublish?: boolean, ttlSeconds?: number, nowSec?: number }} opts
 */
export function signSfuRoomToken({
  apiKey,
  apiSecret,
  identity,
  room,
  name,
  canPublish = true,
  ttlSeconds = 3600,
  nowSec = Math.floor(Date.now() / 1000)
}) {
  if (!apiKey || !apiSecret) {
    throw new Error('SFU apiKey and apiSecret are required');
  }
  const header = { alg: 'HS256', typ: 'JWT' };
  const payload = {
    iss: apiKey,
    sub: String(identity),
    nbf: nowSec - 5,
    iat: nowSec,
    exp: nowSec + Math.max(60, ttlSeconds),
    name: name || String(identity),
    video: {
      roomJoin: true,
      room: String(room),
      canPublish: Boolean(canPublish),
      canSubscribe: true,
      canPublishData: true
    }
  };

  const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`;
  const sig = crypto.createHmac('sha256', apiSecret).update(signingInput).digest('base64url');
  return `${signingInput}.${sig}`;
}
