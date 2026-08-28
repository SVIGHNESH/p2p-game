import { describe, expect, it } from 'vitest';
import { needsRepaint, samePose, sameStyle, type FigureStyle } from '../src/render/repaint.js';
import { mixPose, type Pose } from '../src/render/pose.js';

const pose = (): Pose => ({
  head: { x: 0, y: -96 },
  neck: { x: 0, y: -80 },
  hip: { x: 0, y: -44 },
  handF: { x: 12, y: -62 },
  handB: { x: -10, y: -60 },
  footF: { x: 10, y: 0 },
  footB: { x: -12, y: 0 },
  elbowF: 1,
  elbowB: -1,
  kneeF: 1,
  kneeB: -1,
  lean: 3,
  down: false,
});

const style = (): FigureStyle => ({
  build: { limb: 7, torso: 12, headR: 14, shoulder: 18 },
  color: 0xff3b3b,
  dark: 0x9d2424,
  inBlock: false,
  strike: null,
});

describe('samePose', () => {
  it('treats a null previous pose as changed', () => {
    expect(samePose(null, pose())).toBe(false);
  });

  it('matches two structurally identical poses', () => {
    expect(samePose(pose(), pose())).toBe(true);
  });

  it('is exact: any moved joint, bend hint, lean or down flag repaints', () => {
    const keys = ['head', 'neck', 'hip', 'handF', 'handB', 'footF', 'footB'] as const;
    for (const k of keys) {
      const b = pose();
      b[k] = { x: b[k].x + 0.0001, y: b[k].y };
      expect(samePose(pose(), b), k).toBe(false);
    }
    for (const k of ['elbowF', 'elbowB', 'kneeF', 'kneeB', 'lean'] as const) {
      const b = pose();
      b[k] = b[k] + 0.5;
      expect(samePose(pose(), b), k).toBe(false);
    }
    expect(samePose(pose(), { ...pose(), down: true })).toBe(false);
  });

  it('holds for a frozen sim: blending a pose with itself is bit-identical at any alpha', () => {
    const p = pose();
    for (const a of [0, 0.13, 0.5, 0.87, 1]) expect(samePose(p, mixPose(p, p, a))).toBe(true);
  });

  it('does not hold once the sim moves the figure again', () => {
    const p = pose();
    const q: Pose = { ...pose(), hip: { x: 4, y: -44 } };
    expect(samePose(p, mixPose(p, q, 0.4))).toBe(false);
  });
});

describe('sameStyle', () => {
  it('treats a null previous style as changed', () => {
    expect(sameStyle(null, style())).toBe(false);
  });

  it('matches two structurally identical styles', () => {
    expect(sameStyle(style(), style())).toBe(true);
  });

  it('repaints on a colour, block or build change', () => {
    expect(sameStyle(style(), { ...style(), color: 0xffffff })).toBe(false);
    expect(sameStyle(style(), { ...style(), dark: 0xffffff })).toBe(false);
    expect(sameStyle(style(), { ...style(), inBlock: true })).toBe(false);
    expect(sameStyle(style(), { ...style(), build: { limb: 8, torso: 12, headR: 14, shoulder: 18 } })).toBe(false);
  });

  it('repaints when the strike glow appears, moves or disappears', () => {
    const strike = { x: 30, y: 60, w: 40, h: 20, kick: false, base: 0xff3b3b };
    const glowing = { ...style(), strike };
    expect(sameStyle(style(), glowing)).toBe(false);
    expect(sameStyle(glowing, style())).toBe(false);
    expect(sameStyle(glowing, { ...style(), strike: { ...strike } })).toBe(true);
    expect(sameStyle(glowing, { ...style(), strike: { ...strike, w: 44 } })).toBe(false);
    expect(sameStyle(glowing, { ...style(), strike: { ...strike, kick: true } })).toBe(false);
  });
});

describe('needsRepaint (idle layer gating)', () => {
  it('skips only when the layer is empty and was already empty', () => {
    expect(needsRepaint(true, true)).toBe(false);
  });

  it('clears once on the frame a layer drains', () => {
    expect(needsRepaint(true, false)).toBe(true);
  });

  it('always repaints a non-empty layer', () => {
    expect(needsRepaint(false, true)).toBe(true);
    expect(needsRepaint(false, false)).toBe(true);
  });
});
