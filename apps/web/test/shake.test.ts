import { describe, expect, it } from 'vitest';
import { SHAKE_DECAY, SHAKE_MAX, shakeAdd, shakeInit, shakeStep } from '../src/render/shake.js';
import { STAGE_BLEED } from '../src/render/stages.js';

const SIM_MS = 1000 / 60;

describe('screen shake', () => {
  it('is silent until an impulse arrives', () => {
    const s = shakeInit();
    expect(shakeStep(s, SIM_MS)).toEqual({ x: 0, y: 0 });
  });

  it('decays to nothing in the same window as the old per-frame decay', () => {
    const s = shakeInit();
    shakeAdd(s, 26, 1, 0);
    const frames = Math.ceil(26 / (SHAKE_DECAY * SIM_MS));
    for (let i = 0; i < frames; i++) shakeStep(s, SIM_MS);
    expect(s.mag).toBe(0);
    expect(shakeStep(s, SIM_MS)).toEqual({ x: 0, y: 0 });
  });

  it('decays by wall-clock time, so refresh rate does not change its duration', () => {
    const a = shakeInit();
    const b = shakeInit();
    shakeAdd(a, 14, 1, 0);
    shakeAdd(b, 14, 1, 0);
    for (let i = 0; i < 10; i++) shakeStep(a, SIM_MS);
    for (let i = 0; i < 24; i++) shakeStep(b, SIM_MS / 2.4);
    expect(b.mag).toBeCloseTo(a.mag, 6);
    expect(b.t).toBeCloseTo(a.t, 6);
  });

  it('kicks along the impact direction, not symmetrically', () => {
    const right = shakeInit();
    const left = shakeInit();
    shakeAdd(right, 20, 1, 0);
    shakeAdd(left, 20, -1, 0);
    const r = shakeStep(right, 4);
    const l = shakeStep(left, 4);
    expect(r.x).toBeGreaterThan(0);
    expect(l.x).toBeCloseTo(-r.x, 6);
  });

  it('ignores a weaker impulse landing inside a bigger one', () => {
    const s = shakeInit();
    shakeAdd(s, 26, 0, 1);
    shakeStep(s, SIM_MS);
    const before = { ...s };
    shakeAdd(s, 5, 1, 0);
    expect(s.mag).toBe(before.mag);
    expect(s.dy).toBe(before.dy);
  });

  it('a stronger impulse takes over the direction and restarts the phase', () => {
    const s = shakeInit();
    shakeAdd(s, 5, 1, 0);
    shakeStep(s, SIM_MS * 2);
    shakeAdd(s, 26, 0, 1);
    expect(s.mag).toBe(26);
    expect(s.t).toBe(0);
    expect(s.dx).toBe(0);
    expect(s.dy).toBe(1);
  });

  it('normalises the impact direction so amplitude comes only from magnitude', () => {
    const s = shakeInit();
    shakeAdd(s, 10, 3, 4);
    expect(Math.hypot(s.dx, s.dy)).toBeCloseTo(1, 12);
    const o = shakeStep(s, 3);
    expect(Math.hypot(o.x, o.y)).toBeLessThanOrEqual(10 * Math.hypot(1, 0.45) + 1e-9);
  });

  it('oscillates rather than jittering: it crosses zero and reverses within one impulse', () => {
    const s = shakeInit();
    shakeAdd(s, 26, 1, 0);
    const xs: number[] = [];
    for (let i = 0; i < 30; i++) xs.push(shakeStep(s, 2).x);
    expect(Math.max(...xs)).toBeGreaterThan(0);
    expect(Math.min(...xs)).toBeLessThan(0);
  });
});

describe('stage bleed', () => {
  it('covers the largest shake the game can request', () => {
    // The world container is offset by the shake with no compensating zoom, so the stage has to be
    // drawn at least SHAKE_MAX px past every view edge or a KO exposes the clear colour.
    expect(STAGE_BLEED).toBeGreaterThanOrEqual(SHAKE_MAX);
  });

  it('is never exceeded by a shake, on either axis', () => {
    const s = shakeInit();
    shakeAdd(s, SHAKE_MAX, 0, 1);
    for (let t = 0; t < 600; t += 4) {
      const o = shakeStep(s, 4);
      expect(Math.abs(o.x)).toBeLessThanOrEqual(STAGE_BLEED);
      expect(Math.abs(o.y)).toBeLessThanOrEqual(STAGE_BLEED);
    }
  });
});
