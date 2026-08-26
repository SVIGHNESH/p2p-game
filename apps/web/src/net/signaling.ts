import {
  CreateRoomResponseSchema,
  IceConfigResponseSchema,
  parseServerMessage,
  type ClientMessage,
  type CreateRoomResponse,
  type IceConfigResponse,
  type ServerMessage,
} from '@gamep2p/protocol';

/** Room identity carried in the invite link hash: `#room=CODE&token=...` (never sent to server logs). */
export interface RoomRef { code: string; token: string }

export function roomFromHash(hash: string): RoomRef | null {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  const code = p.get('room');
  const token = p.get('token');
  return code && token ? { code, token } : null;
}

export function inviteLink(room: RoomRef): string {
  const u = new URL(window.location.href);
  u.hash = `room=${room.code}&token=${room.token}`;
  return u.toString();
}

export async function createRoom(): Promise<CreateRoomResponse> {
  const r = await fetch('/rooms', { method: 'POST' });
  if (!r.ok) throw new Error(r.status === 429 ? 'Too many rooms created, wait a minute' : `Could not create room (${r.status})`);
  return CreateRoomResponseSchema.parse(await r.json());
}

export async function fetchIceConfig(room: RoomRef): Promise<IceConfigResponse> {
  const r = await fetch(`/ice-config?room=${encodeURIComponent(room.code)}&token=${encodeURIComponent(room.token)}`);
  if (!r.ok) throw new Error(r.status === 403 ? 'Room not found or expired' : `ICE config failed (${r.status})`);
  return IceConfigResponseSchema.parse(await r.json());
}

export interface SignalingHandlers {
  onMessage(m: ServerMessage): void;
  onClose(reason: string): void;
}

/** Thin WebSocket wrapper for `/ws`. Sends `join` as soon as the socket opens. */
export class SignalingClient {
  private ws: WebSocket | null = null;
  private closed = false;

  constructor(private readonly room: RoomRef, private readonly h: SignalingHandlers) {}

  connect(): Promise<void> {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const url = `${proto}://${location.host}/ws?room=${encodeURIComponent(this.room.code)}&token=${encodeURIComponent(this.room.token)}`;
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      let opened = false;
      ws.onopen = () => {
        opened = true;
        this.send({ type: 'join' });
        resolve();
      };
      ws.onmessage = (ev) => {
        const m = typeof ev.data === 'string' ? parseServerMessage(ev.data) : null;
        if (m) this.h.onMessage(m);
      };
      ws.onerror = () => {
        if (!opened) reject(new Error('Signaling connection failed - room may not exist'));
      };
      ws.onclose = (ev) => {
        if (!opened) reject(new Error('Signaling connection refused'));
        else if (!this.closed) this.h.onClose(ev.reason || 'signaling closed');
      };
    });
  }

  send(m: ClientMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  close(): void {
    this.closed = true;
    if (this.ws && this.ws.readyState < WebSocket.CLOSING) {
      this.send({ type: 'leave' });
      this.ws.close(1000, 'leave');
    }
    this.ws = null;
  }
}
