import { describe, expect, it } from 'vitest';
import { MOTION_PREFS, flashScale, motionLabel, nextMotion, resolveMotion, screenTransition, shakeScale } from '../src/ui/motion.js';
import { clampMotion, loadMotion, saveMotion } from '../src/prefs.js';

describe('resolveMotion', () => {
  it('follows the OS on auto', () => {
    expect(resolveMotion('auto', true)).toBe(true);
    expect(resolveMotion('auto', false)).toBe(false);
  });
  it('overrides the OS in both directions', () => {
    expect(resolveMotion('full', true)).toBe(false);
    expect(resolveMotion('reduced', false)).toBe(true);
  });
});

describe('nextMotion', () => {
  it('cycles forwards and backwards through every value', () => {
    expect(MOTION_PREFS.map((p) => nextMotion(p))).toEqual(['full', 'reduced', 'auto']);
    expect(nextMotion('auto', -1)).toBe('reduced');
    expect(nextMotion(nextMotion('full'), -1)).toBe('full');
  });
});

describe('motionLabel', () => {
  it('spells out what auto resolved to', () => {
    expect(motionLabel('auto', true)).toBe('AUTO (REDUCED)');
    expect(motionLabel('auto', false)).toBe('AUTO (FULL)');
    expect(motionLabel('reduced', false)).toBe('REDUCED');
  });
});

describe('multipliers', () => {
  it('drops the shake entirely but only dims the flash', () => {
    expect(shakeScale(true)).toBe(0);
    expect(shakeScale(false)).toBe(1);
    expect(flashScale(true)).toBeGreaterThan(0);
    expect(flashScale(true)).toBeLessThan(flashScale(false));
  });
  it('cross-fades without a zoom when reduced', () => {
    const r = screenTransition(true);
    expect(r.scaleIn).toBe(1);
    expect(r.scaleOut).toBe(1);
    expect(r.duration).toBeLessThan(screenTransition(false).duration);
    expect(screenTransition(false).scaleIn).toBeGreaterThan(1);
  });
});

describe('motion preference storage', () => {
  it('falls back to auto for anything unrecognised', () => {
    expect(clampMotion(null)).toBe('auto');
    expect(clampMotion('sideways')).toBe('auto');
    expect(clampMotion('reduced')).toBe('reduced');
  });
  it('round-trips through storage', () => {
    const map = new Map<string, string>();
    const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
    expect(loadMotion(storage)).toBe('auto');
    expect(saveMotion('reduced', storage)).toBe('reduced');
    expect(loadMotion(storage)).toBe('reduced');
    expect(saveMotion('nonsense', storage)).toBe('auto');
  });
});
