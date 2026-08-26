import { readFileSync } from 'node:fs';
import { decode, encode, type Message } from '@gamep2p/protocol';
import { parseCharacter, xorshift32, type Character, type SimEvent } from '@gamep2p/sim';
import { Session } from '../src/index.js';

export function loadChar(id: string): Character {
  return parseCharacter(JSON.parse(readFileSync(new URL(`../../sim/characters/${id}.json`, import.meta.url), 'utf8')));
}
export const KAEL = loadChar('kael');
export const BRAK = loadChar('brak');
export const CHARS = [KAEL, BRAK] as const;

export function inputStream(seed: number, frames: number): Uint16Array {
  const out = new Uint16Array(frames + 1);
  let r = seed | 0 || 1;
  for (let i = 1; i <= frames; i++) {
    r = xorshift32(r);
    out[i] = i > 1 && (r & 1) ? out[i - 1]! : (r >>> 8) & 0xff;
  }
  return out;
}

export interface NetOpts { latencyMs: number; jitterMs: number; loss: number; seed: number }

/** Simulated unreliable, unordered link. Packets are encoded/decoded to exercise the codec. */
export class FakeNet {
  private queues: [{ at: number; data: Uint8Array }[], { at: number; data: Uint8Array }[]] = [[], []];
  private r: number;
  constructor(private o: NetOpts) { this.r = o.seed | 0 || 1; }
  private rnd(): number { this.r = xorshift32(this.r); return (this.r >>> 8) / 0x1000000; }
  send(from: 0 | 1, msg: Message, now: number): void {
    if (this.rnd() < this.o.loss) return;
    const at = now + this.o.latencyMs + this.rnd() * this.o.jitterMs;
    this.queues[from === 0 ? 1 : 0].push({ at, data: encode(msg).slice() });
  }
  deliver(to: 0 | 1, now: number): Message[] {
    const q = this.queues[to];
    const ready = q.filter((p) => p.at <= now).sort((a, b) => a.at - b.at);
    this.queues[to] = q.filter((p) => p.at > now);
    return ready.map((p) => decode(p.data));
  }
}

export function runPair(opts: NetOpts & { frames: number; inputDelay?: number; onDesync?: () => void; events?: SimEvent[][] }) {
  const streams = [inputStream(11, opts.frames + 50), inputStream(22, opts.frames + 50)];
  const desyncs: number[] = [];
  const sessions = [0, 1].map((p) => new Session({
    localPlayer: p as 0 | 1, seed: 1234, chars: CHARS, inputDelay: opts.inputDelay ?? 2,
    onDesync: () => desyncs.push(p),
    onEvent: opts.events ? (e) => opts.events![p]!.push(e) : undefined,
  }));
  const net = new FakeNet(opts);
  const ticks = [0, 0];
  const stalls = [0, 0];
  const rollbacks = [0, 0];
  let now = 0;
  // Run until both peers reach the target frame; each peer ticks every 16.67 ms with slight drift.
  let guard = 0;
  while ((sessions[0]!.frame() < opts.frames || sessions[1]!.frame() < opts.frames) && guard++ < opts.frames * 20) {
    for (const p of [0, 1] as const) {
      const s = sessions[p]!;
      for (const m of net.deliver(p, now)) for (const reply of s.receive(m, now)) net.send(p, reply, now);
      if (s.frame() >= opts.frames) continue;
      const res = s.tick(streams[p]![ticks[p]! + 1] ?? 0, now);
      if (res.stepped) ticks[p]!++;
      else stalls[p]!++;
      rollbacks[p]! += res.rolledBack;
      for (const m of res.out) net.send(p, m, now);
    }
    now += 1000 / 60;
  }
  // Drain: bring both peers to the same target frame, then keep exchanging (without stepping)
  // until every scheduled input has been confirmed on both sides.
  const target = Math.max(sessions[0]!.frame(), sessions[1]!.frame());
  for (let i = 0; i < 120; i++) {
    now += 1000 / 60;
    for (const p of [0, 1] as const) {
      const s = sessions[p]!;
      for (const m of net.deliver(p, now)) for (const reply of s.receive(m, now)) net.send(p, reply, now);
      if (s.frame() < target) {
        for (const m of s.tick(0, now).out) net.send(p, m, now);
      } else {
        s.resync();
        net.send(p, s.resendInputs(), now);
      }
    }
  }
  return { sessions, desyncs, stalls, rollbacks, streams };
}

