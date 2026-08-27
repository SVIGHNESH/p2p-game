import { describe, expect, it } from 'vitest';
import { hudDirty } from '../src/ui/hudDirty.js';
import type { HudState } from '../src/match.js';

const base = (over: Partial<HudState> = {}): HudState => ({
  frame: 0,
  hp: [1, 1],
  wins: [0, 0],
  round: 0,
  timer: 99,
  phase: 1,
  combo: [0, 0],
  matchWinner: -1,
  hitstop: 0,
  ...over,
});

const G: [number, number] = [1, 1];

describe('hudDirty', () => {
  it('is dirty on the first frame', () => {
    expect(hudDirty(null, base(), G, G, false)).toBe(true);
  });

  it('is clean when only the frame counter advanced', () => {
    expect(hudDirty(base(), base({ frame: 1 }), G, G, false)).toBe(false);
  });

  it('ignores fields the HUD never draws', () => {
    const next = base({ frame: 9, hitstop: 12, matchWinner: 0 });
    expect(hudDirty(base(), next, G, G, false)).toBe(false);
  });

  it.each([
    ['timer', base({ timer: 98 })],
    ['round', base({ round: 1 })],
    ['phase', base({ phase: 2 })],
    ['p1 hp', base({ hp: [0.9, 1] })],
    ['p2 hp', base({ hp: [1, 0.9] })],
    ['p1 wins', base({ wins: [1, 0] })],
    ['p2 wins', base({ wins: [0, 1] })],
    ['p1 combo', base({ combo: [2, 0] })],
    ['p2 combo', base({ combo: [0, 2] })],
  ])('is dirty when %s changes', (_name, next) => {
    expect(hudDirty(base(), next, G, G, false)).toBe(true);
  });

  it('is dirty when a ghost bar moves even though hp did not', () => {
    expect(hudDirty(base(), base({ frame: 1 }), [1, 1], [0.8, 1], false)).toBe(true);
    expect(hudDirty(base(), base({ frame: 1 }), [1, 1], [1, 0.8], false)).toBe(true);
  });

  it('tracks every frame during replay playback, so single-frame stepping shows', () => {
    expect(hudDirty(base({ frame: 0 }), base({ frame: 1 }), G, G, true)).toBe(true);
  });

  it('does not track the frame counter outside replay playback', () => {
    expect(hudDirty(base(), base({ frame: 60 }), G, G, false)).toBe(false);
  });
});
