import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { Slot } from '@gamep2p/protocol';

export const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const MAX_ROOMS = 200;
export const ROOM_IDLE_MS = 10 * 60 * 1000;

export interface Room<TConn> {
  code: string;
  token: string;
  createdAt: number;
  lastActivity: number;
  /** index 0 = P1, index 1 = P2 */
  slots: [TConn | null, TConn | null];
}

export interface RoomStoreOptions {
  now?: () => number;
  maxRooms?: number;
  idleMs?: number;
}

/**
 * In-memory room registry. Rooms are keyed by a 6-char code; a token issued at
 * creation gates both the WebSocket join and /ice-config so outsiders cannot
 * use the relay. Idle rooms are reaped by `sweep()`.
 */
export class RoomStore<TConn = unknown> {
  private rooms = new Map<string, Room<TConn>>();
  private readonly now: () => number;
  readonly maxRooms: number;
  readonly idleMs: number;

  constructor(opts: RoomStoreOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.maxRooms = opts.maxRooms ?? MAX_ROOMS;
    this.idleMs = opts.idleMs ?? ROOM_IDLE_MS;
  }

  get size(): number {
    return this.rooms.size;
  }

  /** Returns null when the concurrent-room cap is reached. */
  create(): Room<TConn> | null {
    this.sweep();
    if (this.rooms.size >= this.maxRooms) return null;
    let code = generateCode();
    while (this.rooms.has(code)) code = generateCode();
    const t = this.now();
    const room: Room<TConn> = {
      code,
      token: randomBytes(24).toString('base64url'),
      createdAt: t,
      lastActivity: t,
      slots: [null, null],
    };
    this.rooms.set(code, room);
    return room;
  }

  get(code: string): Room<TConn> | undefined {
    return this.rooms.get(code);
  }

  /** Constant-time token check for a room; false when the room does not exist. */
  authorize(code: string, token: string): Room<TConn> | null {
    const room = this.rooms.get(code);
    if (!room) return null;
    const a = Buffer.from(room.token);
    const b = Buffer.from(token);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    return room;
  }

  touch(room: Room<TConn>): void {
    room.lastActivity = this.now();
  }

  /** Assign the lowest free slot; null when the room is full. */
  join(room: Room<TConn>, conn: TConn): Slot | null {
    this.touch(room);
    if (room.slots[0] === null) {
      room.slots[0] = conn;
      return 1;
    }
    if (room.slots[1] === null) {
      room.slots[1] = conn;
      return 2;
    }
    return null;
  }

  leave(room: Room<TConn>, conn: TConn): Slot | null {
    this.touch(room);
    if (room.slots[0] === conn) {
      room.slots[0] = null;
      return 1;
    }
    if (room.slots[1] === conn) {
      room.slots[1] = null;
      return 2;
    }
    return null;
  }

  peerOf(room: Room<TConn>, conn: TConn): { slot: Slot; conn: TConn } | null {
    if (room.slots[0] === conn) return room.slots[1] ? { slot: 2, conn: room.slots[1] } : null;
    if (room.slots[1] === conn) return room.slots[0] ? { slot: 1, conn: room.slots[0] } : null;
    return null;
  }

  delete(code: string): void {
    this.rooms.delete(code);
  }

  /** Remove rooms idle longer than idleMs with nobody connected. Returns reaped rooms. */
  sweep(): Room<TConn>[] {
    const t = this.now();
    const reaped: Room<TConn>[] = [];
    for (const room of this.rooms.values()) {
      const occupied = room.slots[0] !== null || room.slots[1] !== null;
      if (!occupied && t - room.lastActivity >= this.idleMs) {
        this.rooms.delete(room.code);
        reaped.push(room);
      }
    }
    return reaped;
  }
}

export function generateCode(): string {
  let s = '';
  for (let i = 0; i < 6; i++) s += ROOM_ALPHABET[randomInt(ROOM_ALPHABET.length)];
  return s;
}
