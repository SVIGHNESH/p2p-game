import { describe, expect, it } from 'vitest';
import { alphaFor, ALPHA_SLACK, SIM_MS } from '../src/render/interp.js';
import { carryOver, MAX_CARRY_MS } from '../src/render/pacer.js';

describe('carryOver', () => {
  it('starts at zero when the snapshot lands on the ideal cadence', () => {
    expect(carryOver(SIM_MS)).toBe(0);
  });

  it('carries a late snapshot forward and an early one back', () => {
    expect(carryOver(SIM_MS + 3)).toBeCloseTo(3, 10);
    expect(carryOver(SIM_MS - 3)).toBeCloseTo(-3, 10);
  });

  it('restarts after a stall or a burst rather than smearing a backlog', () => {
    expect(carryOver(SIM_MS + MAX_CARRY_MS + 0.01)).toBe(0);
    expect(carryOver(SIM_MS * 10)).toBe(0);
    expect(carryOver(0)).toBe(0);
  });

  it('is well behaved on garbage input', () => {
    expect(carryOver(Number.NaN)).toBe(0);
  });

  it('stays inside the slack the interpolator honours', () => {
    for (const e of [SIM_MS + MAX_CARRY_MS, SIM_MS - MAX_CARRY_MS]) {
      const a = carryOver(e) / SIM_MS;
      expect(alphaFor(carryOver(e))).toBeCloseTo(a, 10);
      expect(Math.abs(a)).toBeLessThanOrEqual(ALPHA_SLACK + 1e-9);
    }
  });

  it('draws a constant distance per millisecond through jittered arrivals', () => {
    // A snapshot advances the fighter by 10 px. Arrivals wobble +/-3 ms around the ideal cadence;
    // the drawn position must still track wall-clock time exactly.
    const STEP = 10;
    const gaps = [SIM_MS + 3, SIM_MS - 3, SIM_MS + 3, SIM_MS - 3, SIM_MS];
    let acc = 0;
    let base = 0; // world position of the older snapshot of the current segment
    let t = 0;
    for (const gap of gaps) {
      const drawn = base + STEP * alphaFor(acc + gap);
      t += gap;
      expect(drawn).toBeCloseTo((STEP / SIM_MS) * t, 9);
      acc = carryOver(acc + gap);
      base += STEP;
    }
  });

  it('holds instead of running away when snapshots stop arriving', () => {
    expect(alphaFor(SIM_MS * 5)).toBe(1 + ALPHA_SLACK);
  });
});

describe('carryOver across a span change', () => {
  it('reconciles against the span of the interval that just elapsed, not the next one', () => {
    // Entering KO slow-motion the next segment becomes two sim frames long, but the accumulator
    // just walked a one-frame segment. Measuring it against the new span reads the 16.67 ms
    // difference as a pacing error and discards a real 2 ms overshoot.
    const elapsed = SIM_MS + 2;
    expect(carryOver(elapsed, SIM_MS)).toBeCloseTo(2, 6);
    expect(carryOver(elapsed, SIM_MS * 2)).toBe(0);
  });
});
