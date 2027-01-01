/**
 * Memory-bounded Token Bucket Rate Limiter.
 * Designed for high-churn WebSocket edges (protects signaling & matchmaking from floods).
 * Swap with a Redis Lua bucket for global cross-node enforcement.
 */
export class TokenBucketLimiter {
  /**
   * @param {{ capacity?: number, refillPerSec?: number, ttlMs?: number, maxKeys?: number }} opts
   */
  constructor({ capacity = 20, refillPerSec = 10, ttlMs = 120_000, maxKeys = 250_000 } = {}) {
    this.capacity = capacity;
    this.refillPerSec = refillPerSec;
    this.ttlMs = ttlMs;
    this.maxKeys = maxKeys;
    /** @type {Map<string, { tokens: number, lastRefill: number, lastSeen: number }>} */
    this.buckets = new Map();
  }

  /**
   * Attempt to consume `cost` tokens for `key`.
   * @param {string} key
   * @param {number} [cost=1]
   * @param {number} [now=Date.now()]
   * @returns {{ allowed: boolean, remaining: number, retryAfterMs: number }}
   */
  consume(key, cost = 1, now = Date.now()) {
    let bucket = this.buckets.get(key);
    if (!bucket) {
      if (this.buckets.size >= this.maxKeys) this.prune(now);
      bucket = { tokens: this.capacity, lastRefill: now, lastSeen: now };
      this.buckets.set(key, bucket);
    }

    const elapsedSec = Math.max(0, (now - bucket.lastRefill) / 1000);
    bucket.tokens = Math.min(this.capacity, bucket.tokens + elapsedSec * this.refillPerSec);
    bucket.lastRefill = now;
    bucket.lastSeen = now;

    if (bucket.tokens >= cost) {
      bucket.tokens -= cost;
      return { allowed: true, remaining: Math.floor(bucket.tokens), retryAfterMs: 0 };
    }

    const deficit = cost - bucket.tokens;
    const retryAfterMs = Math.ceil((deficit / this.refillPerSec) * 1000);
    return { allowed: false, remaining: 0, retryAfterMs };
  }

  /** Evict stale buckets so memory stays strictly bounded. */
  prune(now = Date.now()) {
    for (const [key, b] of this.buckets) {
      if (now - b.lastSeen > this.ttlMs) this.buckets.delete(key);
    }
    if (this.buckets.size >= this.maxKeys) {
      const drop = Math.ceil(this.maxKeys * 0.1);
      let removed = 0;
      for (const key of this.buckets.keys()) {
        this.buckets.delete(key);
        if (++removed >= drop) break;
      }
    }
  }

  get size() {
    return this.buckets.size;
  }
}
