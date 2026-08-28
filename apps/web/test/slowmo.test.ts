import { describe, expect, it } from 'vitest';
import { PHASE_ROUND_END, slowmoActive, slowmoHeld, spanMs } from '../src/render/slowmo.js';
import { alphaFor, SIM_MS } from '../src/render/interp.js';
import { carryOver } from '../src/render/pacer.js';

const F = 60;

describe('slowmo window', () => {
  it('is active only during a KO round end, inside the window', () => {
    expect(slowmoActive(PHASE_ROUND_END, 1, 1, F)).toBe(true);
    expect(slowmoActive(PHASE_ROUND_END, 1, F, F)).toBe(true);
    expect(slowmoActive(PHASE_ROUND_END, 1, F + 1, F)).toBe(false);
    expect(slowmoActive(PHASE_ROUND_END, 0, 1, F)).toBe(false); // time over, not a KO
    expect(slowmoActive(1, 1, 1, F)).toBe(false); // still fighting
  });

  it('holds on the odd frames the sim skips and steps on the even ones', () => {
    expect(slowmoHeld(PHASE_ROUND_END, 1, 1, F)).toBe(true);
    expect(slowmoHeld(PHASE_ROUND_END, 1, 2, F)).toBe(false);
    expect(slowmoHeld(PHASE_ROUND_END, 1, 59, F)).toBe(true);
    expect(slowmoHeld(PHASE_ROUND_END, 1, 61, F)).toBe(false); // past the window
    expect(slowmoHeld(1, 1, 1, F)).toBe(false);
  });

  it('stretches the segment to two sim frames while active', () => {
    expect(spanMs(false)).toBe(SIM_MS);
    expect(spanMs(true)).toBe(SIM_MS * 2);
  });
});

describe('span-aware interpolation clock', () => {
  it('reaches the halfway point after a whole sim frame of slow-mo', () => {
    expect(alphaFor(SIM_MS, spanMs(true))).toBeCloseTo(0.5, 10);
    expect(alphaFor(SIM_MS, spanMs(false))).toBeCloseTo(1, 10);
  });

  it('completes the stretched segment only after two sim frames', () => {
    expect(alphaFor(SIM_MS * 2, spanMs(true))).toBeCloseTo(1, 10);
  });

  it('keeps the default span for callers that pass none', () => {
    expect(alphaFor(SIM_MS)).toBeCloseTo(1, 10);
    expect(carryOver(SIM_MS)).toBeCloseTo(0, 10);
  });

  it('rejects a degenerate span instead of dividing by it', () => {
    expect(alphaFor(SIM_MS, 0)).toBe(0);
    expect(alphaFor(SIM_MS, Number.NaN)).toBe(0);
    expect(carryOver(SIM_MS, 0)).toBe(0);
  });

  it('carries the error against the stretched span, not the sim frame', () => {
    // A slow-mo segment that ran 2 ms long starts the next one 2 ms in, not a whole frame in.
    expect(carryOver(SIM_MS * 2 + 2, spanMs(true))).toBeCloseTo(2, 10);
    expect(carryOver(SIM_MS * 2, spanMs(true))).toBeCloseTo(0, 10);
  });
});
