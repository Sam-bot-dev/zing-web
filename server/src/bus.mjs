import { EventEmitter } from 'node:events';

/**
 * Pluggable cluster Pub/Sub bus.
 * Uses Redis Pub/Sub when `REDIS_URL` is configured (and `ioredis` is installed)
 * so stateless WebSocket signaling nodes can broadcast rooms/signals across regions.
 * Falls back transparently to an in-process EventEmitter for local development.
 */
export async function createEventBus(redisUrl = process.env.REDIS_URL) {
  if (!redisUrl) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(0);
    return {
      mode: 'memory',
      async publish(channel, message) {
        emitter.emit(channel, message);
      },
      async subscribe(channel, handler) {
        emitter.on(channel, handler);
        return () => emitter.off(channel, handler);
      },
      async close() {
        emitter.removeAllListeners();
      }
    };
  }

  const { default: Redis } = await import('ioredis');
  const pub = new Redis(redisUrl, { maxRetriesPerRequest: null, enableReadyCheck: true });
  const sub = new Redis(redisUrl, { maxRetriesPerRequest: null, enableReadyCheck: true });
  const handlers = new Map();

  sub.on('message', (channel, raw) => {
    const set = handlers.get(channel);
    if (!set) return;
    let parsed;
    try { parsed = JSON.parse(raw); } catch { return; }
    for (const fn of set) fn(parsed);
  });

  return {
    mode: 'redis',
    async publish(channel, message) {
      await pub.publish(channel, JSON.stringify(message));
    },
    async subscribe(channel, handler) {
      let set = handlers.get(channel);
      if (!set) {
        set = new Set();
        handlers.set(channel, set);
        await sub.subscribe(channel);
      }
      set.add(handler);
      return async () => {
        set.delete(handler);
        if (set.size === 0) {
          handlers.delete(channel);
          await sub.unsubscribe(channel);
        }
      };
    },
    async close() {
      await Promise.allSettled([pub.quit(), sub.quit()]);
    }
  };
}
