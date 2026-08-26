import { describe, it, expect, afterEach } from 'vitest';
import WebSocket from 'ws';
import { createHmac } from 'node:crypto';
import { buildApp, type App } from '../src/app.js';
import { RoomStore } from '../src/rooms.js';
import { parseServerMessage, type ServerMessage } from '@gamep2p/protocol';

const ORIGIN = 'https://game.example';
let app: App | null = null;
let clock = 1_000_000;

async function start(extra: Parameters<typeof buildApp>[0] = {}) {
  app = buildApp({ allowedOrigins: [ORIGIN], now: () => clock, roomsPerMinute: 3, ...extra });
  const address = await app.fastify.listen({ port: 0, host: '127.0.0.1' });
  return address;
}
afterEach(async () => {
  await app?.close();
  app = null;
});

async function createRoom() {
  const res = await app!.fastify.inject({ method: 'POST', url: '/rooms' });
  expect(res.statusCode).toBe(200);
  return res.json() as { code: string; token: string };
}

class Client {
  ws: WebSocket;
  inbox: ServerMessage[] = [];
  private waiters: ((m: ServerMessage) => void)[] = [];
  constructor(url: string, origin?: string) {
    this.ws = new WebSocket(url, origin ? { origin } : {});
    this.ws.on('message', (d) => {
      const m = parseServerMessage(d.toString());
      if (!m) throw new Error('unparseable server message: ' + d.toString());
      const w = this.waiters.shift();
      if (w) w(m);
      else this.inbox.push(m);
    });
  }
  open() {
    return new Promise<void>((res, rej) => {
      this.ws.once('open', res);
      this.ws.once('unexpected-response', (_r, resp) => rej(new Error('status ' + resp.statusCode)));
      this.ws.once('error', rej);
    });
  }
  next(): Promise<ServerMessage> {
    const m = this.inbox.shift();
    if (m) return Promise.resolve(m);
    return new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('timeout waiting for message')), 2000);
      this.waiters.push((x) => {
        clearTimeout(t);
        res(x);
      });
    });
  }
  send(o: unknown) {
    this.ws.send(typeof o === 'string' ? o : JSON.stringify(o));
  }
  close() {
    this.ws.close();
  }
}

describe('http', () => {
  it('healthz reports room count', async () => {
    await start();
    const res = await app!.fastify.inject({ method: 'GET', url: '/healthz' });
    expect(res.json()).toEqual({ ok: true, rooms: 0 });
  });

  it('creates rooms with valid code/token and rate-limits per IP', async () => {
    await start();
    const r = await createRoom();
    expect(r.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(r.token.length).toBeGreaterThanOrEqual(16);
    await createRoom();
    await createRoom();
    const res = await app!.fastify.inject({ method: 'POST', url: '/rooms' });
    expect(res.statusCode).toBe(429);
    expect(res.json().code).toBe('rate-limited');
  });

  it('refuses rooms past the concurrent cap', async () => {
    await start({ maxRooms: 1, roomsPerMinute: 100 });
    await createRoom();
    const res = await app!.fastify.inject({ method: 'POST', url: '/rooms' });
    expect(res.statusCode).toBe(503);
  });

  it('ice-config requires a valid room token and signs coturn credentials', async () => {
    await start({ turn: { secret: 'shh', host: 'turn.example', ttlSeconds: 60, tls: true } });
    const r = await createRoom();
    const bad = await app!.fastify.inject({ method: 'GET', url: `/ice-config?room=${r.code}&token=wrongwrongwrongwrong` });
    expect(bad.statusCode).toBe(403);
    const none = await app!.fastify.inject({ method: 'GET', url: `/ice-config` });
    expect(none.statusCode).toBe(403);
    const ok = await app!.fastify.inject({ method: 'GET', url: `/ice-config?room=${r.code}&token=${r.token}` });
    expect(ok.statusCode).toBe(200);
    const body = ok.json();
    expect(body.ttlSeconds).toBe(60);
    expect(body.iceServers[0]).toEqual({ urls: 'stun:turn.example:3478' });
    const turn = body.iceServers[1];
    expect(turn.urls).toContain('turns:turn.example:5349?transport=tcp');
    const expiry = Math.floor(clock / 1000) + 60;
    expect(turn.username).toBe(`${expiry}:${r.code}`);
    expect(turn.credential).toBe(createHmac('sha1', 'shh').update(turn.username).digest('base64'));
  });

  it('omits TURN when no secret is configured', async () => {
    await start();
    const r = await createRoom();
    const ok = await app!.fastify.inject({ method: 'GET', url: `/ice-config?room=${r.code}&token=${r.token}` });
    expect(ok.json().iceServers).toHaveLength(1);
  });
});

describe('websocket signaling', () => {
  it('rejects upgrade with bad origin, bad path, bad token, or unknown room', async () => {
    const base = (await start()).replace('http', 'ws');
    const r = await createRoom();
    const tryOpen = (url: string, origin?: string) => new Client(url, origin).open();
    await expect(tryOpen(`${base}/ws?room=${r.code}&token=${r.token}`, 'https://evil.example')).rejects.toThrow('403');
    await expect(tryOpen(`${base}/ws?room=${r.code}&token=${r.token}`)).rejects.toThrow('403');
    await expect(tryOpen(`${base}/nope?room=${r.code}&token=${r.token}`, ORIGIN)).rejects.toThrow('404');
    await expect(tryOpen(`${base}/ws?room=${r.code}&token=nopenopenopenopenope`, ORIGIN)).rejects.toThrow('403');
    await expect(tryOpen(`${base}/ws?room=ZZZZZZ&token=${r.token}`, ORIGIN)).rejects.toThrow('403');
    await expect(tryOpen(`${base}/ws?room=bad&token=${r.token}`, ORIGIN)).rejects.toThrow('400');
  });

  it('runs the full room lifecycle: slots, relay, leave, full', async () => {
    const base = (await start()).replace('http', 'ws');
    const r = await createRoom();
    const url = `${base}/ws?room=${r.code}&token=${r.token}`;

    const a = new Client(url, ORIGIN);
    await a.open();
    a.send({ type: 'offer', sdp: { type: 'offer', sdp: 'x' } });
    expect(await a.next()).toMatchObject({ type: 'error', code: 'not-joined' });
    a.send({ type: 'join' });
    expect(await a.next()).toEqual({ type: 'slot', slot: 1, peerPresent: false });

    const b = new Client(url, ORIGIN);
    await b.open();
    b.send({ type: 'join' });
    expect(await b.next()).toEqual({ type: 'slot', slot: 2, peerPresent: true });
    expect(await a.next()).toEqual({ type: 'peer-joined', slot: 2 });

    // relay verbatim
    a.send({ type: 'offer', sdp: { type: 'offer', sdp: 'v=0 a' } });
    expect(await b.next()).toEqual({ type: 'offer', sdp: { type: 'offer', sdp: 'v=0 a' } });
    b.send({ type: 'answer', sdp: { type: 'answer', sdp: 'v=0 b' } });
    expect(await a.next()).toEqual({ type: 'answer', sdp: { type: 'answer', sdp: 'v=0 b' } });
    const cand = { candidate: 'candidate:1 1 udp 1 10.0.0.1 5000 typ host', sdpMid: '0', sdpMLineIndex: 0 };
    b.send({ type: 'ice', candidate: cand });
    expect(await a.next()).toEqual({ type: 'ice', candidate: cand });

    // malformed input is answered with bad-message and does not disconnect
    a.send('{not json');
    expect(await a.next()).toMatchObject({ type: 'error', code: 'bad-message' });
    a.send({ type: 'ice', candidate: { candidate: 5 } });
    expect(await a.next()).toMatchObject({ type: 'error', code: 'bad-message' });

    // third player is refused
    const c = new Client(url, ORIGIN);
    await c.open();
    c.send({ type: 'join' });
    expect(await c.next()).toMatchObject({ type: 'error', code: 'room-full' });
    c.close();

    // leave frees the slot and notifies the peer
    b.send({ type: 'leave' });
    expect(await a.next()).toEqual({ type: 'leave', slot: 2 });
    const d = new Client(url, ORIGIN);
    await d.open();
    d.send({ type: 'join' });
    expect(await d.next()).toEqual({ type: 'slot', slot: 2, peerPresent: true });
    expect(await a.next()).toEqual({ type: 'peer-joined', slot: 2 });

    // abrupt socket close also notifies
    a.ws.terminate();
    expect(await d.next()).toEqual({ type: 'leave', slot: 1 });
    d.close();
  });
});

describe('RoomStore', () => {
  it('sweeps idle empty rooms but keeps occupied ones', () => {
    let t = 0;
    const store = new RoomStore<string>({ now: () => t, idleMs: 100 });
    const idle = store.create()!;
    const busy = store.create()!;
    store.join(busy, 'p1');
    t = 100;
    const reaped = store.sweep();
    expect(reaped.map((r) => r.code)).toEqual([idle.code]);
    expect(store.get(busy.code)).toBeDefined();
    store.leave(busy, 'p1');
    t = 250;
    expect(store.sweep()).toHaveLength(1);
    expect(store.size).toBe(0);
  });

  it('authorize rejects wrong tokens', () => {
    const store = new RoomStore();
    const r = store.create()!;
    expect(store.authorize(r.code, r.token)).toBe(r);
    expect(store.authorize(r.code, r.token + 'x')).toBeNull();
    expect(store.authorize('AAAAAA', r.token)).toBeNull();
  });
});
