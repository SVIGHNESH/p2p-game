import { describe, expect, it } from 'vitest';
import { GHOST_HOLD_MS, ghostInit, ghostStep } from '../src/ui/ghostHp.js';

describe('ghostStep', () => {
  it('holds the pre-hit value for the hold window', () => {
    let g = ghostInit(1);
    g = ghostStep(g, 0.8, 1000);
    expect(g.value).toBe(1);
    g = ghostStep(g, 0.8, 1000 + GHOST_HOLD_MS - 1);
    expect(g.value).toBe(1);
  });

  it('drains to the fill once the hold elapses', () => {
    let g = ghostStep(ghostInit(1), 0.8, 1000);
    g = ghostStep(g, 0.8, 1000 + GHOST_HOLD_MS);
    expect(g).toEqual({ value: 0.8, since: null });
  });

  it('keeps the high-water mark across a combo instead of stepping down', () => {
    let g = ghostStep(ghostInit(1), 0.9, 1000);
    g = ghostStep(g, 0.75, 1100);
    g = ghostStep(g, 0.6, 1200);
    expect(g.value).toBe(1);
    expect(g.since).toBe(1000);
    g = ghostStep(g, 0.6, 1000 + GHOST_HOLD_MS);
    expect(g.value).toBe(0.6);
  });

  it('snaps up on a round reset so gold never trails a refill', () => {
    let g = ghostStep(ghostInit(1), 0.3, 1000);
    g = ghostStep(g, 1, 1100);
    expect(g).toEqual({ value: 1, since: null });
  });

  it('restarts the hold on a later, separate hit', () => {
    let g = ghostStep(ghostInit(1), 0.8, 0);
    g = ghostStep(g, 0.8, GHOST_HOLD_MS);
    g = ghostStep(g, 0.5, 5000);
    expect(g).toEqual({ value: 0.8, since: 5000 });
  });

  it('is a no-op while health is unchanged', () => {
    const g = ghostInit(0.42);
    expect(ghostStep(g, 0.42, 9)).toEqual({ value: 0.42, since: null });
  });
});
