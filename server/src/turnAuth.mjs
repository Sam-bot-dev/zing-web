import crypto from 'node:crypto';

/**
 * Generates ephemeral TURN REST API credentials compatible with coturn (`use-auth-secret`).
 * Never expose long-lived static TURN passwords to browsers.
 *
 * @param {{ userId: string, secret: string, urls?: string[], ttlSeconds?: number, nowSec?: number }} opts
 */
export function createTurnCredentials({
  userId,
  secret,
  urls = ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'],
  ttlSeconds = 3600,
  nowSec = Math.floor(Date.now() / 1000)
}) {
  if (!secret) {
    return { iceServers: urls.map(u => ({ urls: u })), expiresAt: nowSec + ttlSeconds, relayEnabled: false };
  }
  const expiresAt = nowSec + Math.max(60, ttlSeconds);
  const safeUser = String(userId || 'anon').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  const username = `${expiresAt}:${safeUser}`;
  const credential = crypto.createHmac('sha1', secret).update(username).digest('base64');

  return {
    expiresAt,
    relayEnabled: true,
    iceServers: [
      ...urls.filter(u => u.startsWith('stun:')).map(u => ({ urls: u })),
      {
        urls: urls.filter(u => u.startsWith('turn:') || u.startsWith('turns:')),
        username,
        credential
      }
    ].filter(entry => Array.isArray(entry.urls) ? entry.urls.length > 0 : Boolean(entry.urls))
  };
}
