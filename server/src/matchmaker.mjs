/**
 * O(1) Interest-Tag Sharded Matchmaker.
 * - Matches users with overlapping normalized interest tags first
 * - Falls back cleanly to a global random FIFO queue per mode ('video' | 'text' | 'audio')
 * - Respects mutual blocklists and instant cancel/skip
 * - Shard this module by region/interest-hash in Redis Streams for 1M+ concurrent queues
 */
export class Matchmaker {
  /** @param {{ maxTagsPerUser?: number, staleMs?: number }} [opts] */
  constructor({ maxTagsPerUser = 6, staleMs = 60_000 } = {}) {
    this.maxTagsPerUser = maxTagsPerUser;
    this.staleMs = staleMs;
    /** @type {Map<string, { id: string, mode: string, tags: string[], blocked: Set<string>, enqueuedAt: number }>} */
    this.waiting = new Map();
    /** @type {Map<string, Set<string>>} key: `${mode}:${tag}` */
    this.tagQueues = new Map();
    /** @type {Map<string, Set<string>>} key: mode */
    this.randomQueues = new Map();
  }

  normalizeTags(tags = []) {
    const out = [];
    const seen = new Set();
    for (const raw of tags) {
      const t = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9\s-]/g, '').slice(0, 24);
      if (t && !seen.has(t)) {
        seen.add(t);
        out.push(t);
        if (out.length >= this.maxTagsPerUser) break;
      }
    }
    return out;
  }

  _addToSet(map, key, id) {
    let s = map.get(key);
    if (!s) { s = new Set(); map.set(key, s); }
    s.add(id);
  }

  _removeFromSet(map, key, id) {
    const s = map.get(key);
    if (!s) return;
    s.delete(id);
    if (s.size === 0) map.delete(key);
  }

  /**
   * Remove a user from every queue they are currently waiting in.
   * @param {string} userId
   */
  dequeue(userId) {
    const entry = this.waiting.get(userId);
    if (!entry) return false;
    this.waiting.delete(userId);
    this._removeFromSet(this.randomQueues, entry.mode, userId);
    for (const tag of entry.tags) {
      this._removeFromSet(this.tagQueues, `${entry.mode}:${tag}`, userId);
    }
    return true;
  }

  _canPair(a, b) {
    if (!a || !b || a.id === b.id || a.mode !== b.mode) return false;
    if (a.blocked.has(b.id) || b.blocked.has(a.id)) return false;
    return true;
  }

  /**
   * Try to match `userId` immediately; otherwise enqueue them.
   * @param {{ id: string, mode?: string, tags?: string[], blockedIds?: string[] }} req
   * @param {number} [now=Date.now()]
   * @returns {{ matched: true, pair: [string, string], sharedTags: string[], mode: string } | { matched: false, queued: true, position: number }}
   */
  enqueueOrMatch({ id, mode = 'video', tags = [], blockedIds = [], allowRandomFallback = true }, now = Date.now()) {
    this.dequeue(id);
    const cleanMode = ['video', 'audio', 'text'].includes(mode) ? mode : 'video';
    const cleanTags = this.normalizeTags(tags);
    const candidate = {
      id,
      mode: cleanMode,
      tags: cleanTags,
      blocked: new Set(blockedIds),
      enqueuedAt: now
    };

    // 1. Try overlapping interest tag buckets first (O(tags) lookup)
    for (const tag of cleanTags) {
      const bucket = this.tagQueues.get(`${cleanMode}:${tag}`);
      if (!bucket) continue;
      for (const peerId of bucket) {
        const other = this.waiting.get(peerId);
        if (!other || now - other.enqueuedAt > this.staleMs) {
          this.dequeue(peerId);
          continue;
        }
        if (this._canPair(candidate, other)) {
          this.dequeue(peerId);
          const sharedTags = cleanTags.filter(t => other.tags.includes(t));
          return { matched: true, pair: [id, peerId], sharedTags, mode: cleanMode };
        }
      }
    }

    // 2. Fallback to FIFO random queue for the same mode
    if (allowRandomFallback) {
      const randBucket = this.randomQueues.get(cleanMode);
      if (randBucket) {
        for (const peerId of randBucket) {
          const other = this.waiting.get(peerId);
          if (!other || now - other.enqueuedAt > this.staleMs) {
            this.dequeue(peerId);
            continue;
          }
          if (this._canPair(candidate, other)) {
            this.dequeue(peerId);
            return { matched: true, pair: [id, peerId], sharedTags: [], mode: cleanMode };
          }
        }
      }
    }

    // 3. No match yet — enqueue cleanly
    this.waiting.set(id, candidate);
    this._addToSet(this.randomQueues, cleanMode, id);
    for (const tag of cleanTags) {
      this._addToSet(this.tagQueues, `${cleanMode}:${tag}`, id);
    }
    return { matched: false, queued: true, position: this.randomQueues.get(cleanMode)?.size || 1 };
  }

  /** Sweep stale queue entries. */
  prune(now = Date.now()) {
    let evicted = 0;
    for (const [id, entry] of this.waiting) {
      if (now - entry.enqueuedAt > this.staleMs) {
        this.dequeue(id);
        evicted += 1;
      }
    }
    return evicted;
  }

  stats() {
    return {
      waitingTotal: this.waiting.size,
      activeTagBuckets: this.tagQueues.size,
      byMode: {
        video: this.randomQueues.get('video')?.size || 0,
        audio: this.randomQueues.get('audio')?.size || 0,
        text: this.randomQueues.get('text')?.size || 0
      }
    };
  }
}
