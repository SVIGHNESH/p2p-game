import { describe, expect, it } from 'vitest';
import { approach, CAM_PAD, cameraTarget, clampCamX, MAX_ZOOM, MIN_ZOOM, zoomFor } from '../src/render/camera.js';

const W = 1280;

describe('zoomFor', () => {
  it('pushes in to the cap when the fighters are point blank', () => {
    expect(zoomFor(40, W)).toBe(MAX_ZOOM);
  });

  it('never zooms out past the authored framing at full screen separation', () => {
    expect(zoomFor(W, W)).toBe(MIN_ZOOM);
  });

  it('is monotonic: more separation is never a tighter zoom', () => {
    let prev = Infinity;
    for (let spread = 0; spread <= W; spread += 40) {
      const z = zoomFor(spread, W);
      expect(z).toBeLessThanOrEqual(prev + 1e-9);
      prev = z;
    }
  });

  it('keeps CAM_PAD of room outside each fighter while zoomed in', () => {
    const spread = 300;
    const z = zoomFor(spread, W);
    expect(W / z).toBeGreaterThanOrEqual(spread + CAM_PAD * 2 - 1e-9);
  });

  it('ignores the sign of the separation', () => {
    expect(zoomFor(-420, W)).toBe(zoomFor(420, W));
  });
});

describe('clampCamX', () => {
  it('keeps the visible slice inside the stage', () => {
    const z = 1.25;
    const half = W / (2 * z);
    expect(clampCamX(0, z, W)).toBeCloseTo(half);
    expect(clampCamX(W, z, W)).toBeCloseTo(W - half);
  });

  it('is pinned to the centre at zoom 1, where the slice is the whole stage', () => {
    expect(clampCamX(120, 1, W)).toBe(W / 2);
    expect(clampCamX(1200, 1, W)).toBe(W / 2);
  });
});

describe('cameraTarget', () => {
  it('follows the midpoint when there is room to pan', () => {
    const t = cameraTarget(600, 800, W);
    expect(t.zoom).toBe(MAX_ZOOM);
    expect(t.x).toBeCloseTo(700);
  });

  it('clamps rather than showing past the corner', () => {
    const t = cameraTarget(60, 200, W);
    expect(t.x).toBeCloseTo(W / 2 / MAX_ZOOM);
  });
});

describe('approach', () => {
  it('eases towards the target', () => {
    expect(approach(0, 100, 0.15, 0.01)).toBeCloseTo(15);
  });

  it('snaps once the remainder is below eps so a settled camera stops jittering', () => {
    expect(approach(99.999, 100, 0.15, 0.01)).toBe(100);
  });
});
