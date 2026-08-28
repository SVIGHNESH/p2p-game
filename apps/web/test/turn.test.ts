import { describe, expect, it } from 'vitest';
import { drawnTurn, MIN_TURN_SCALE, TURN_MS, turnStep } from '../src/render/turn.js';

describe('turnStep', () => {
  it('takes TURN_MS to cross from one facing to the other', () => {
    let v = -1;
    let ms = 0;
    while (v !== 1 && ms < 1000) { v = turnStep(v, 1, 10); ms += 10; }
    expect(v).toBe(1);
    expect(ms).toBeGreaterThanOrEqual(TURN_MS);
    expect(ms).toBeLessThanOrEqual(TURN_MS + 10);
  });

  it('covers the same ground per millisecond at any refresh rate', () => {
    const slow = turnStep(-1, 1, 16.67);
    let fast = -1;
    for (let i = 0; i < 2; i++) fast = turnStep(fast, 1, 16.67 / 2);
    expect(fast).toBeCloseTo(slow, 10);
  });

  it('lands exactly on the target and then stops moving', () => {
    const v = turnStep(0.99, 1, 1000);
    expect(v).toBe(1);
    expect(turnStep(v, 1, 16)).toBe(v);
  });

  it('reverses mid-turn without overshooting', () => {
    const half = turnStep(-1, 1, TURN_MS / 2);
    expect(half).toBeCloseTo(0, 6);
    const back = turnStep(half, -1, TURN_MS / 2);
    expect(back).toBe(-1);
  });

  it('ignores non-advancing and non-finite deltas, and resolves a garbage scale', () => {
    expect(turnStep(0.5, 1, 0)).toBe(0.5);
    expect(turnStep(0.5, 1, Number.NaN)).toBe(0.5);
    expect(turnStep(Number.NaN, -1, 16)).toBe(-1);
  });

  it('clamps a huge step (tab resume) to finishing the turn, not overshooting it', () => {
    expect(turnStep(-1, 1, 10_000)).toBe(1);
  });
});

describe('drawnTurn', () => {
  it('passes a settled facing straight through', () => {
    expect(drawnTurn(1, 1)).toBe(1);
    expect(drawnTurn(-1, -1)).toBe(-1);
  });

  it('never draws the figure thinner than MIN_TURN_SCALE', () => {
    expect(drawnTurn(0.01, 1)).toBe(MIN_TURN_SCALE);
    expect(drawnTurn(-0.01, 1)).toBe(-MIN_TURN_SCALE);
    expect(drawnTurn(0, -1)).toBe(-MIN_TURN_SCALE);
  });
});
