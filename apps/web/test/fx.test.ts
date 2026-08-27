import { describe, expect, it } from 'vitest';
import {
  BANNER_EASE, clampDelta, MAX_DELTA, SPARK_DRAG, stepBannerScale, stepFlash, stepSparks, type Spark,
} from '../src/render/fx.js';

const spark = (over: Partial<Spark> = {}): Spark =>
  ({ x: 0, y: 0, vx: 10, vy: -4, life: 20, max: 20, color: 0, size: 6, ...over });

/** Run `steps` cosmetic frames of `dt` each and return the surviving sparks. */
function run(sparks: Spark[], dt: number, steps: number): Spark[] {
  let cur = sparks;
  for (let i = 0; i < steps; i++) cur = stepSparks(cur, dt);
  return cur;
}

describe('clampDelta', () => {
  it('passes normal deltas through', () => {
    expect(clampDelta(1)).toBe(1);
    expect(clampDelta(0.4)).toBeCloseTo(0.4);
  });

  it('caps the huge delta a backgrounded tab hands back', () => {
    expect(clampDelta(600)).toBe(MAX_DELTA);
  });

  it('treats non-positive or non-finite deltas as no time passing', () => {
    expect(clampDelta(0)).toBe(0);
    expect(clampDelta(-3)).toBe(0);
    expect(clampDelta(NaN)).toBe(0);
  });
});

describe('stepSparks', () => {
  it('drags velocity by the same amount over equal wall-clock time at any refresh rate', () => {
    const at60 = run([spark()], 1, 12)[0]!;
    const at144 = run([spark()], 0.4, 30)[0]!;
    expect(at144.vx).toBeCloseTo(at60.vx, 6);
    // Position is Euler-integrated, so it converges rather than matching bit for bit.
    expect(Math.abs(at144.x - at60.x) / at60.x).toBeLessThan(0.05);
  });

  it('matches the old per-frame drag exactly when stepped one 60 Hz frame at a time', () => {
    const s = run([spark()], 1, 5)[0]!;
    expect(s.vx).toBeCloseTo(10 * SPARK_DRAG ** 5, 6);
  });

  it('drops sparks once their life runs out', () => {
    expect(run([spark({ life: 3 })], 1, 3)).toHaveLength(0);
    expect(run([spark({ life: 3 })], 1, 2)).toHaveLength(1);
  });

  it('keeps sparks alive for the same wall-clock span regardless of refresh rate', () => {
    // 20 frames of life: still alive just under, gone just past, at double refresh rate.
    expect(run([spark()], 0.5, 39)).toHaveLength(1);
    expect(run([spark()], 0.5, 40)).toHaveLength(0);
  });

  it('accelerates downward under gravity', () => {
    const s = run([spark({ vy: 0 })], 1, 4)[0]!;
    expect(s.vy).toBeCloseTo(2, 6);
    expect(s.y).toBeGreaterThan(0);
  });
});

describe('stepFlash', () => {
  it('fades over the same wall-clock span at any refresh rate', () => {
    let a = 1;
    for (let i = 0; i < 6; i++) a = stepFlash(a, 1);
    let b = 1;
    for (let i = 0; i < 12; i++) b = stepFlash(b, 0.5);
    expect(b).toBeCloseTo(a, 6);
  });

  it('never goes negative', () => {
    expect(stepFlash(0.1, 10)).toBe(0);
  });
});

describe('stepBannerScale', () => {
  it('matches the old per-frame ease at 60 Hz', () => {
    expect(stepBannerScale(1.6, 1)).toBeCloseTo(1.6 + (1 - 1.6) * BANNER_EASE, 6);
  });

  it('reaches the same scale over equal wall-clock time at 144 Hz', () => {
    let a = 1.6;
    for (let i = 0; i < 5; i++) a = stepBannerScale(a, 1);
    let b = 1.6;
    for (let i = 0; i < 12; i++) b = stepBannerScale(b, 5 / 12);
    expect(b).toBeCloseTo(a, 6);
  });

  it('approaches 1 without overshooting on a large delta', () => {
    const s = stepBannerScale(1.6, MAX_DELTA);
    expect(s).toBeLessThan(1.02);
    expect(s).toBeGreaterThanOrEqual(1);
  });
});
