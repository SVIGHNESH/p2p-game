import { describe, expect, it } from 'vitest';
import { groundShadow, SHADOW_ALPHA, SHADOW_RX, SHADOW_RY } from '../src/render/shadow.js';

describe('groundShadow', () => {
  it('is full size on the floor', () => {
    expect(groundShadow(0)).toEqual({ rx: SHADOW_RX, ry: SHADOW_RY, alpha: SHADOW_ALPHA });
  });

  it('shrinks and fades with height', () => {
    const low = groundShadow(50);
    const high = groundShadow(150);
    expect(high.rx).toBeLessThan(low.rx);
    expect(high.alpha).toBeLessThan(low.alpha);
    expect(high.ry).toBe(SHADOW_RY);
  });

  it('clamps at the top of a jump instead of inverting', () => {
    const far = groundShadow(10000);
    expect(far.rx).toBe(SHADOW_RX - 18);
    expect(far.alpha).toBeCloseTo(SHADOW_ALPHA - 0.3, 10);
  });

  it('treats a below-floor or non-finite height as grounded', () => {
    for (const air of [-12, NaN, Infinity]) {
      expect(groundShadow(air)).toEqual({ rx: SHADOW_RX, ry: SHADOW_RY, alpha: SHADOW_ALPHA });
    }
  });
});
