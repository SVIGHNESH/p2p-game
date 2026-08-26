import Fastify, { type FastifyInstance } from 'fastify';
import { WebSocketServer, type WebSocket } from 'ws';
import type { IncomingMessage } from 'node:http';
import {
  RoomCode,
  RoomToken,
  parseClientMessage,
  type ServerMessage,
  type ServerErrorCode,
  type Slot,
} from '@gamep2p/protocol';
import { RoomStore, type Room } from './rooms.js';
import { RateLimiter } from './rateLimit.js';
import { buildIceConfig, type TurnOptions } from './turn.js';

export interface AppOptions {
  /** Allowed browser Origins for the WS upgrade. Empty = allow any (dev). */
  allowedOrigins?: string[];
  turn?: TurnOptions;
  now?: () => number;
  maxRooms?: number;
  roomIdleMs?: number;
  /** POST /rooms per-IP limit per minute. */
  roomsPerMinute?: number;
  /** Trust X-Forwarded-For (behind Caddy). */
  trustProxy?: boolean;
  logger?: boolean;
}

interface Conn {
  ws: WebSocket;
  room: Room<Conn>;
  slot: Slot | null;
}

export interface App {
  fastify: FastifyInstance;
  rooms: RoomStore<Conn>;
  close(): Promise<void>;
}

const SWEEP_INTERVAL_MS = 30_000;

export function buildApp(opts: AppOptions = {}): App {
  const now = opts.now ?? Date.now;
  const fastify = Fastify({ logger: opts.logger ?? false, trustProxy: opts.trustProxy ?? false });
  const rooms = new RoomStore<Conn>({
    now,
    ...(opts.maxRooms !== undefined ? { maxRooms: opts.maxRooms } : {}),
    ...(opts.roomIdleMs !== undefined ? { idleMs: opts.roomIdleMs } : {}),
  });
  const limiter = new RateLimiter(opts.roomsPerMinute ?? 10, 60_000, now);
  const allowedOrigins = new Set(opts.allowedOrigins ?? []);
  const turn: TurnOptions = opts.turn ?? { secret: '', host: 'localhost' };

  fastify.get('/healthz', async () => ({ ok: true, rooms: rooms.size }));

  fastify.post('/rooms', async (req, reply) => {
    if (!limiter.allow(req.ip)) {
      return reply.code(429).send({ code: 'rate-limited', message: 'Too many rooms created' });
    }
    const room = rooms.create();
    if (!room) return reply.code(503).send({ code: 'room-full', message: 'Server is full' });
    return { code: room.code, token: room.token };
  });

  fastify.get<{ Querystring: { token?: string; room?: string } }>('/ice-config', async (req, reply) => {
    const code = RoomCode.safeParse(req.query.room);
    const token = RoomToken.safeParse(req.query.token);
    const room = code.success && token.success ? rooms.authorize(code.data, token.data) : null;
    if (!room) return reply.code(403).send({ code: 'bad-token', message: 'Invalid room token' });
    rooms.touch(room);
    return buildIceConfig(turn, room.code, now());
  });

  // --- WebSocket signaling (noServer so Origin/token are checked at upgrade) ---
  const wss = new WebSocketServer({ noServer: true, maxPayload: 96 * 1024 });

  const send = (ws: WebSocket, msg: ServerMessage) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };
  const sendError = (ws: WebSocket, code: ServerErrorCode, message: string) =>
    send(ws, { type: 'error', code, message });

  function originAllowed(req: IncomingMessage): boolean {
    if (allowedOrigins.size === 0) return true;
    const origin = req.headers.origin;
    return origin !== undefined && allowedOrigins.has(origin);
  }

  fastify.server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/ws') return rejectUpgrade(socket, 404);
    if (!originAllowed(req)) return rejectUpgrade(socket, 403);
    const code = RoomCode.safeParse(url.searchParams.get('room'));
    const token = RoomToken.safeParse(url.searchParams.get('token'));
    if (!code.success || !token.success) return rejectUpgrade(socket, 400);
    const room = rooms.authorize(code.data, token.data);
    if (!room) return rejectUpgrade(socket, 403);
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
      attach(ws, room);
    });
  });

  function attach(ws: WebSocket, room: Room<Conn>) {
    const conn: Conn = { ws, room, slot: null };
    ws.on('message', (data, isBinary) => {
      if (isBinary) return sendError(ws, 'bad-message', 'Binary frames are not accepted');
      const msg = parseClientMessage(data.toString());
      if (!msg) return sendError(ws, 'bad-message', 'Invalid message');
      rooms.touch(room);
      switch (msg.type) {
        case 'join': {
          if (conn.slot !== null) return send(ws, { type: 'slot', slot: conn.slot, peerPresent: !!rooms.peerOf(room, conn) });
          const slot = rooms.join(room, conn);
          if (slot === null) return sendError(ws, 'room-full', 'Room already has two players');
          conn.slot = slot;
          const peer = rooms.peerOf(room, conn);
          send(ws, { type: 'slot', slot, peerPresent: peer !== null });
          if (peer) send(peer.conn.ws, { type: 'peer-joined', slot });
          return;
        }
        case 'offer':
        case 'answer':
        case 'ice': {
          if (conn.slot === null) return sendError(ws, 'not-joined', 'Send join first');
          const peer = rooms.peerOf(room, conn);
          if (peer) send(peer.conn.ws, msg);
          return;
        }
        case 'leave':
          ws.close(1000, 'leave');
          return;
      }
    });
    ws.on('close', () => detach(conn));
    ws.on('error', () => detach(conn));
  }

  function detach(conn: Conn) {
    if (conn.slot === null) return;
    const peer = rooms.peerOf(conn.room, conn);
    const slot = rooms.leave(conn.room, conn);
    conn.slot = null;
    if (peer && slot !== null) send(peer.conn.ws, { type: 'leave', slot });
  }

  const sweep = setInterval(() => rooms.sweep(), SWEEP_INTERVAL_MS);
  sweep.unref();

  return {
    fastify,
    rooms,
    async close() {
      clearInterval(sweep);
      for (const ws of wss.clients) ws.close(1001, 'server shutdown');
      wss.close();
      await fastify.close();
    },
  };
}

function rejectUpgrade(socket: import('node:stream').Duplex, status: number) {
  const text = status === 403 ? 'Forbidden' : status === 404 ? 'Not Found' : 'Bad Request';
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}
