import { describe, expect, it } from 'vitest';
import { MsgType } from '@gamep2p/protocol';
import { createState, fnv1a, step, type SimEvent } from '@gamep2p/sim';
import { Session, runReplay } from '../src/index.js';
import { CHARS, FakeNet, inputStream, runPair } from './helpers.js';

/** Ground truth: the sim run offline with the same delayed inputs. */
function reference(streams: Uint16Array[], frames: number, delay: number): Int32Array {
  const s = createState(1234);
  for (let f = 1; f <= frames; f++) {
    const a = f <= delay ? 0 : streams[0]![f - delay]!;
    const b = f <= delay ? 0 : streams[1]![f - delay]!;
    step(s, [a, b], CHARS);
  }
  return s;
}

describe('two-peer rollback harness', () => {
  it('converges to identical state with no network impairment', () => {
    const r = runPair({ latencyMs: 0, jitterMs: 0, loss: 0, seed: 1, frames: 600 });
    expect(r.desyncs).toEqual([]);
    expectConverged(r.sessions);
  });

  it('converges under 80 ms latency, 40 ms jitter, 10% loss and matches the offline reference', () => {
    const frames = 1800;
    const r = runPair({ latencyMs: 80, jitterMs: 40, loss: 0.1, seed: 7, frames });
    expect(r.desyncs).toEqual([]);
    expect(r.rollbacks[0]! + r.rollbacks[1]!).toBeGreaterThan(0);
    expectConverged(r.sessions);
    const ref = reference(r.streams, frames, 2);
    const rep = r.sessions[0]!.replay();
    const replayed = runReplay({ ...rep, inputs: rep.inputs.slice(0, frames * 2) }, CHARS);
    expect(Array.from(replayed)).toEqual(Array.from(ref));
    expect(fnv1a(replayed)).toBe(fnv1a(ref));
  });

  it('stalls instead of predicting more than maxRollback frames when the link is dead', () => {
    const s = new Session({ localPlayer: 0, seed: 1, chars: CHARS, inputDelay: 2, maxRollback: 8 });
    let waiting = 0;
    for (let i = 0; i < 40; i++) {
      const res = s.tick(0, i * 16);
      if (res.stall === 'waiting') waiting++;
    }
    // frames 1..2 are pre-confirmed; may predict up to 8 beyond -> frame 10 max.
    expect(s.frame()).toBe(10);
    expect(waiting).toBe(30);
    expect(s.connectionStatus(0)).toBe('ok'); // never heard from peer, no timer yet
  });

  it('reports connection lost / forfeit from silence', () => {
    const s = new Session({ localPlayer: 0, seed: 1, chars: CHARS });
    s.receive({ type: MsgType.PING, timestamp: 0 }, 1000);
    expect(s.connectionStatus(2000)).toBe('ok');
    expect(s.connectionStatus(4500)).toBe('lost');
    expect(s.connectionStatus(11_500)).toBe('forfeit');
  });

  it('does not emit duplicate events when a frame is re-simulated by rollback', () => {
    const events: SimEvent[][] = [[], []];
    const r = runPair({ latencyMs: 100, jitterMs: 30, loss: 0.2, seed: 3, frames: 900, events });
    expect(r.rollbacks[0]! + r.rollbacks[1]!).toBeGreaterThan(0);
    for (const list of events) {
      const seen = new Set<string>();
      for (const e of list) {
        const key = `${e.frame}:${e.type}:${e.player}:${e.data}`;
        expect(seen.has(key)).toBe(false);
        seen.add(key);
      }
      // frames must be non-decreasing: rollback never re-emits older frames
      for (let i = 1; i < list.length; i++) expect(list[i]!.frame).toBeGreaterThanOrEqual(list[i - 1]!.frame);
    }
  });

  it('detects a desync when one peer diverges', () => {
    const streams = [inputStream(1, 400), inputStream(2, 400)];
    const desync: number[] = [];
    const a = new Session({ localPlayer: 0, seed: 5, chars: CHARS, onDesync: (d) => desync.push(d.frame) });
    const b = new Session({ localPlayer: 1, seed: 5, chars: CHARS, onDesync: (d) => desync.push(d.frame) });
    const net = new FakeNet({ latencyMs: 0, jitterMs: 0, loss: 0, seed: 1 });
    let now = 0;
    for (let i = 1; i <= 200; i++) {
      for (const m of net.deliver(0, now)) for (const x of a.receive(m, now)) net.send(0, x, now);
      for (const m of net.deliver(1, now)) for (const x of b.receive(m, now)) net.send(1, x, now);
      for (const m of a.tick(streams[0]![i]!, now).out) net.send(0, m, now);
      for (const m of b.tick(streams[1]![i]!, now).out) net.send(1, m, now);
      if (i === 50) b.state[3] = 12345; // corrupt round timer on one side
      now += 16.67;
    }
    expect(desync.length).toBeGreaterThan(0);
    expect(a.isDesynced() || b.isDesynced()).toBe(true);
  });

  it('input delay 0 works', () => {
    const r = runPair({ latencyMs: 30, jitterMs: 10, loss: 0.05, seed: 9, frames: 600, inputDelay: 0 });
    expect(r.desyncs).toEqual([]);
    expectConverged(r.sessions);
  });
});

/**
 * Both peers ran the same confirmed input stream, and each live (rollback-produced) state equals
 * the offline replay of that stream. Peers may end a frame or two apart because of clock-sync skips.
 */
function expectConverged(sessions: Session[]): void {
  const [a, b] = sessions as [Session, Session];
  const ra = a.replay().inputs;
  const rb = b.replay().inputs;
  const n = Math.min(ra.length, rb.length);
  expect(ra.slice(0, n)).toEqual(rb.slice(0, n));
  for (const s of [a, b]) {
    expect(s.confirmedFrame()).toBe(s.frame());
    const rep = runReplay(s.replay(), CHARS);
    expect(rep[0]).toBe(s.frame());
    expect(Array.from(rep)).toEqual(Array.from(s.state));
  }
}
