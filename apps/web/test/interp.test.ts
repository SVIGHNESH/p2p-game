import { describe, expect, it } from 'vitest';
import { alphaFor, ALPHA_SLACK, lerpPos, SIM_MS, SNAP_DIST } from '../src/render/interp.js';

describe('alphaFor', () => {
  it('is 0 at a fresh sim frame and 1 after a full frame', () => {
    expect(alphaFor(0)).toBe(0);
    expect(alphaFor(SIM_MS)).toBe(1);
  });

  it('is proportional inside a frame', () => {
    expect(alphaFor(SIM_MS / 2)).toBeCloseTo(0.5, 6);
  });

  it('allows a slack frame either side for jittered snapshot arrivals', () => {
    expect(alphaFor(SIM_MS * (1 + ALPHA_SLACK / 2))).toBeCloseTo(1 + ALPHA_SLACK / 2, 6);
    expect(alphaFor(-SIM_MS * (ALPHA_SLACK / 2))).toBeCloseTo(-ALPHA_SLACK / 2, 6);
  });

  it('clamps at the slack when the sim stalls or the clock goes backwards', () => {
    expect(alphaFor(SIM_MS * 4)).toBe(1 + ALPHA_SLACK);
    expect(alphaFor(-SIM_MS * 4)).toBe(-ALPHA_SLACK);
    expect(alphaFor(NaN)).toBe(0);
  });
});

describe('lerpPos', () => {
  it('walks from the previous position to the current one', () => {
    expect(lerpPos(0, 10, 20, 30, 0)).toEqual({ x: 0, y: 10 });
    expect(lerpPos(0, 10, 20, 30, 0.5)).toEqual({ x: 10, y: 20 });
    expect(lerpPos(0, 10, 20, 30, 1)).toEqual({ x: 20, y: 30 });
  });

  it('snaps instead of smearing across a teleport (round reset)', () => {
    const far = lerpPos(1000, 500, 1000 - SNAP_DIST - 1, 500, 0.5);
    expect(far).toEqual({ x: 1000 - SNAP_DIST - 1, y: 500 });
  });

  it('interpolates a jump arc that stays under the snap distance', () => {
    const p = lerpPos(400, 600, 408, 570, 0.25);
    expect(p.x).toBeCloseTo(402, 6);
    expect(p.y).toBeCloseTo(592.5, 6);
  });
});
