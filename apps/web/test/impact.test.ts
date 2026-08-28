import { describe, expect, it } from 'vitest';
import { IMPACT_IN_MS, IMPACT_OUT_MS, IMPACT_ZOOM, impactStep, impactZoom } from '../src/render/impact.js';

describe('impactStep', () => {
  it('charges to full over IMPACT_IN_MS of hitstop', () => {
    expect(impactStep(0, true, IMPACT_IN_MS / 2)).toBeCloseTo(0.5, 6);
    expect(impactStep(0, true, IMPACT_IN_MS)).toBe(1);
  });

  it('clamps the charge at 1 however long hitstop lasts', () => {
    expect(impactStep(1, true, IMPACT_IN_MS * 5)).toBe(1);
  });

  it('releases to zero over IMPACT_OUT_MS once hitstop ends', () => {
    expect(impactStep(1, false, IMPACT_OUT_MS / 4)).toBeCloseTo(0.75, 6);
    expect(impactStep(1, false, IMPACT_OUT_MS)).toBe(0);
    expect(impactStep(0, false, 1000)).toBe(0);
  });

  it('releases slower than it charges, so the push-in outlives hitstop', () => {
    expect(IMPACT_OUT_MS).toBeGreaterThan(IMPACT_IN_MS);
  });

  it('is refresh-rate independent: many small steps match one big one', () => {
    let fine = 0;
    for (let i = 0; i < 6; i++) fine = impactStep(fine, true, IMPACT_IN_MS / 12);
    expect(fine).toBeCloseTo(impactStep(0, true, IMPACT_IN_MS / 2), 6);
  });

  it('resolves rather than smears a tab-resume sized step', () => {
    expect(impactStep(1, false, 60_000)).toBe(0);
  });

  it('ignores non-positive and non-finite deltas, and sanitises the energy', () => {
    expect(impactStep(0.4, true, 0)).toBe(0.4);
    expect(impactStep(0.4, true, -5)).toBe(0.4);
    expect(impactStep(0.4, true, Number.NaN)).toBe(0.4);
    expect(impactStep(Number.NaN, false, 10)).toBe(0);
    expect(impactStep(5, true, 0)).toBe(1);
    expect(impactStep(-2, true, 0)).toBe(0);
  });
});

describe('impactZoom', () => {
  it('maps energy onto the push-in multiplier', () => {
    expect(impactZoom(0, false)).toBe(1);
    expect(impactZoom(1, false)).toBeCloseTo(1 + IMPACT_ZOOM, 6);
    expect(impactZoom(0.5, false)).toBeCloseTo(1 + IMPACT_ZOOM / 2, 6);
  });

  it('is removed entirely under reduced motion', () => {
    expect(impactZoom(1, true)).toBe(1);
  });

  it('clamps out-of-range and non-finite energy', () => {
    expect(impactZoom(9, false)).toBeCloseTo(1 + IMPACT_ZOOM, 6);
    expect(impactZoom(-9, false)).toBe(1);
    expect(impactZoom(Number.NaN, false)).toBe(1);
  });
});
