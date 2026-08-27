import { describe, expect, it } from 'vitest';
import { Sfx, type SfxContext } from '../src/audio/sfx.js';
import type { SimEvent } from '@gamep2p/sim';

/** Fake AudioContext that records node creation but plays nothing. */
function fakeCtx(): SfxContext & { nodes: number } {
  const param = () => ({ value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const node = (extra: object = {}) => {
    c.nodes++;
    return { connect() {}, start() {}, stop() {}, gain: param(), frequency: param(), type: '', ...extra } as never;
  };
  const c = {
    nodes: 0,
    currentTime: 0,
    state: 'running',
    sampleRate: 48000,
    destination: {} as AudioNode,
    resume: async () => {},
    createOscillator: () => node(),
    createGain: () => node(),
    createBufferSource: () => node(),
    createBiquadFilter: () => node(),
    createBuffer: (_c: number, len: number) => ({ getChannelData: () => new Float32Array(len) }) as never,
  };
  return c;
}

const ev = (frame: number, type: SimEvent['type'], player = 0, data = 10): SimEvent => ({ frame, type, player, data, x: 0, y: 0 });

describe('Sfx', () => {
  it('plays each (frame,type,player) once, so rolled-back re-simulation does not repeat sounds', () => {
    const ctx = fakeCtx();
    const sfx = new Sfx(0.5, ctx);
    expect(sfx.play([ev(10, 'hit'), ev(10, 'hit', 1)])).toBe(2);
    // Rollback re-simulates frame 10 and emits the same events again.
    expect(sfx.play([ev(10, 'hit'), ev(10, 'hit', 1)])).toBe(0);
    expect(sfx.play([ev(11, 'hit')])).toBe(1);
    expect(sfx.played).toBe(3);
  });
  it('ignores silent event types and skips synthesis when muted', () => {
    const ctx = fakeCtx();
    const sfx = new Sfx(0, ctx);
    expect(sfx.play([ev(1, 'hit'), ev(1, 'round_end', -1), ev(1, 'match_end', -1)])).toBe(0);
    const before = ctx.nodes;
    sfx.setVolume(0.8);
    expect(sfx.play([ev(2, 'block'), ev(2, 'tech')])).toBe(1);
    expect(ctx.nodes).toBeGreaterThan(before);
  });
  it('reset forgets history for a new match', () => {
    const sfx = new Sfx(1, fakeCtx());
    sfx.play([ev(5, 'ko', -1)]);
    sfx.reset();
    expect(sfx.play([ev(5, 'ko', -1)])).toBe(1);
  });
});
