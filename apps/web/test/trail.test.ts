import { describe, expect, it } from 'vitest';
import { SNAP_DIST } from '../src/render/interp.js';
import {
  TRAIL_ALPHA, TRAIL_GAP_MS, TRAIL_MAX, TRAIL_MS, TRAIL_SPEED,
  trailAlpha, trailPush, trailStep, trailWorthy, type TrailSample,
} from '../src/render/trail.js';

const pose = {} as TrailSample['pose'];
const sample = (x: number, color = 0x4fb0ff) => ({ x, y: 0, scaleX: 1, pose, color });

describe('trailWorthy', () => {
  it('ignores a slow step and accepts a fast one', () => {
    expect(trailWorthy(TRAIL_SPEED - 1, 0, SNAP_DIST)).toBe(false);
    expect(trailWorthy(TRAIL_SPEED + 1, 0, SNAP_DIST)).toBe(true);
  });
  it('rejects a teleport so a warp does not smear a trail across the stage', () => {
    expect(trailWorthy(SNAP_DIST + 1, 0, SNAP_DIST)).toBe(false);
  });
  it('measures speed in both axes', () => {
    expect(trailWorthy(0, TRAIL_SPEED + 1, SNAP_DIST)).toBe(true);
  });
});

describe('trailPush', () => {
  it('honours the emit gap against the freshest sample', () => {
    const one = trailPush([], sample(0));
    expect(one).toHaveLength(1);
    expect(trailPush(one, sample(10))).toHaveLength(1);
    const aged = trailStep(one, TRAIL_GAP_MS);
    expect(trailPush(aged, sample(10))).toHaveLength(2);
  });
  it('caps the live samples, dropping the oldest', () => {
    let s: TrailSample[] = [];
    for (let i = 0; i < TRAIL_MAX + 3; i++) {
      s = trailPush(s.map((v) => ({ ...v, life: v.life - TRAIL_GAP_MS })), sample(i));
    }
    expect(s).toHaveLength(TRAIL_MAX);
    expect(s[s.length - 1]!.x).toBe(TRAIL_MAX + 2);
  });
});

describe('trailStep', () => {
  it('ages samples and drops the expired ones', () => {
    const s = trailStep(trailPush([], sample(0)), TRAIL_MS - 1);
    expect(s[0]!.life).toBe(1);
    expect(trailStep(s, 1)).toHaveLength(0);
  });
  it('ignores a non-finite or negative delta', () => {
    const s = trailPush([], sample(0));
    expect(trailStep(s, Number.NaN)[0]!.life).toBe(TRAIL_MS);
    expect(trailStep(s, -50)[0]!.life).toBe(TRAIL_MS);
  });
});

describe('trailAlpha', () => {
  it('fades linearly from birth to expiry and clamps outside', () => {
    expect(trailAlpha(TRAIL_MS)).toBeCloseTo(TRAIL_ALPHA);
    expect(trailAlpha(TRAIL_MS / 2)).toBeCloseTo(TRAIL_ALPHA / 2);
    expect(trailAlpha(0)).toBe(0);
    expect(trailAlpha(-5)).toBe(0);
    expect(trailAlpha(TRAIL_MS * 2)).toBeCloseTo(TRAIL_ALPHA);
  });
});

describe('trailPush colour', () => {
  it('keeps the colour each sample was emitted with', () => {
    // A dash emits a blue ghost; the fighter is then hit and turns white. The older ghost must
    // still be blue - the trail is a record of past frames, not a re-render of the current one.
    const blue = trailPush([], sample(0, 0x4fb0ff));
    const aged: TrailSample[] = blue.map((v) => ({ ...v, life: v.life - TRAIL_GAP_MS }));
    const both = trailPush(aged, sample(10, 0xffffff));
    expect(both.map((v) => v.color)).toEqual([0x4fb0ff, 0xffffff]);
    expect(trailStep(both, 10).map((v) => v.color)).toEqual([0x4fb0ff, 0xffffff]);
  });
});
