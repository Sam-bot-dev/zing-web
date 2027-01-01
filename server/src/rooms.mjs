/**
 * Scalable Room Registry.
 * Tracks Study (Pomodoro sync), Music (track/embed + Open Jam stage), Chill, and Private Call rooms.
 * Enforces strict host permissions (kick, allow-back, Open Jam stage) on the server side.
 */
export class RoomRegistry {
  /** @param {{ maxParticipants?: number, idleTtlMs?: number }} [opts] */
  constructor({ maxParticipants = 200, idleTtlMs = 3_600_000 } = {}) {
    this.maxParticipants = maxParticipants;
    this.idleTtlMs = idleTtlMs;
    /** @type {Map<string, any>} */
    this.rooms = new Map();
  }

  /**
   * Create or join a room.
   * First creator becomes `hostId`; subsequent users join as guests unless explicitly allowed back.
   */
  join({ roomId, userId, name = 'Guest', mode = 'call', now = Date.now() }) {
    const id = String(roomId || '').trim().toUpperCase();
    if (!id) return { ok: false, error: 'INVALID_ROOM_ID' };

    let room = this.rooms.get(id);
    if (!room) {
      room = {
        id,
        mode: ['call', 'study', 'music', 'chill'].includes(mode) ? mode : 'call',
        hostId: userId,
        createdAt: now,
        updatedAt: now,
        participants: new Map(),
        banned: new Set(),
        pomo: { total: 1500, left: 1500, running: false, phase: 'Focus', updatedAt: now },
        music: { openJam: false, trackIdx: 0, playing: false, embedUrl: null, label: null }
      };
      this.rooms.set(id, room);
    }

    if (room.banned.has(userId)) {
      return { ok: false, error: 'REMOVED_BY_HOST' };
    }
    if (!room.participants.has(userId) && room.participants.size >= this.maxParticipants) {
      return { ok: false, error: 'ROOM_FULL' };
    }

    room.participants.set(userId, {
      id: userId,
      name: String(name).slice(0, 32),
      role: room.hostId === userId ? 'host' : 'guest',
      goal: '',
      joinedAt: now
    });
    room.updatedAt = now;

    return { ok: true, room: this.serialize(room), role: room.hostId === userId ? 'host' : 'guest' };
  }

  leave(roomId, userId, now = Date.now()) {
    const id = String(roomId || '').trim().toUpperCase();
    const room = this.rooms.get(id);
    if (!room) return { ok: false };
    room.participants.delete(userId);
    room.updatedAt = now;

    if (room.participants.size === 0) {
      this.rooms.delete(id);
      return { ok: true, closed: true, newHostId: null };
    }

    let newHostId = null;
    if (room.hostId === userId) {
      const next = room.participants.values().next().value;
      room.hostId = next.id;
      next.role = 'host';
      newHostId = next.id;
    }
    return { ok: true, closed: false, newHostId, room: this.serialize(room) };
  }

  kick(roomId, actorId, targetId) {
    const room = this.rooms.get(String(roomId || '').trim().toUpperCase());
    if (!room) return { ok: false, error: 'ROOM_NOT_FOUND' };
    if (room.hostId !== actorId) return { ok: false, error: 'FORBIDDEN' };
    if (targetId === actorId) return { ok: false, error: 'CANNOT_KICK_SELF' };
    room.participants.delete(targetId);
    room.banned.add(targetId);
    room.updatedAt = Date.now();
    return { ok: true, room: this.serialize(room) };
  }

  allowBack(roomId, actorId, targetId) {
    const room = this.rooms.get(String(roomId || '').trim().toUpperCase());
    if (!room) return { ok: false, error: 'ROOM_NOT_FOUND' };
    if (room.hostId !== actorId) return { ok: false, error: 'FORBIDDEN' };
    room.banned.delete(targetId);
    room.updatedAt = Date.now();
    return { ok: true };
  }

  setStage(roomId, actorId, openJam) {
    const room = this.rooms.get(String(roomId || '').trim().toUpperCase());
    if (!room) return { ok: false, error: 'ROOM_NOT_FOUND' };
    if (room.hostId !== actorId) return { ok: false, error: 'FORBIDDEN' };
    room.music.openJam = Boolean(openJam);
    room.updatedAt = Date.now();
    return { ok: true, music: room.music };
  }

  updatePomo(roomId, state, now = Date.now()) {
    const room = this.rooms.get(String(roomId || '').trim().toUpperCase());
    if (!room) return { ok: false, error: 'ROOM_NOT_FOUND' };
    room.pomo = {
      total: Math.max(60, Math.min(7200, Number(state.total) || 1500)),
      left: Math.max(0, Math.min(7200, Number(state.left) || 1500)),
      running: Boolean(state.running),
      phase: state.phase === 'Break' ? 'Break' : 'Focus',
      updatedAt: now
    };
    room.updatedAt = now;
    return { ok: true, pomo: room.pomo };
  }

  serialize(room) {
    return {
      id: room.id,
      mode: room.mode,
      hostId: room.hostId,
      participants: [...room.participants.values()],
      pomo: room.pomo,
      music: room.music
    };
  }

  prune(now = Date.now()) {
    let removed = 0;
    for (const [id, room] of this.rooms) {
      if (room.participants.size === 0 || now - room.updatedAt > this.idleTtlMs) {
        this.rooms.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  stats() {
    let totalParticipants = 0;
    for (const r of this.rooms.values()) totalParticipants += r.participants.size;
    return { activeRooms: this.rooms.size, totalParticipants };
  }
}
