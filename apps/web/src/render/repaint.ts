import type { Build, Pose, Pt } from './pose.js';

/**
 * Figure repaint gating.
 *
 * Since iteration 25 the fighters are painted once per *display* frame, which on a 144 Hz monitor
 * is 2.4x the sim rate. Each paint tears down and rebuilds a `Graphics` from scratch: ~12 stroked
 * segments, four fills and a re-tessellation of the lot. That is the right cost while the figure is
 * actually moving - it is what makes limbs travel at display rate - but a large fraction of frames
 * ask for a figure identical to the one already on screen:
 *
 * - hitstop freezes the sim for 8-12 frames on every hit, so `mixPose` blends two identical poses
 *   and returns bit-identical numbers whatever the interpolation alpha is;
 * - KO slow-motion holds each snapshot for two sim frames (see slowmo.ts);
 * - the offline pause menu and a paused replay hold the clock still entirely;
 * - a downed fighter's `lying` pose is constant for the whole knockdown.
 *
 * Rebuilding an identical figure cannot change a pixel, so skipping it is free frame time returned
 * to the parts of the frame that do move - exactly during impacts, which is when the frame is most
 * loaded (sparks, screen shake, the impact push-in). Purely cosmetic: the comparison decides only
 * whether to re-issue the same draw calls.
 *
 * The comparison is bit-exact rather than epsilon-based on purpose. Anything that moves at all
 * repaints; only a genuinely unchanged figure is skipped, so no motion is ever quantised away.
 */

const samePt = (a: Pt, b: Pt): boolean => a.x === b.x && a.y === b.y;

/** Bit-exact equality of two blended poses. */
export function samePose(a: Pose | null | undefined, b: Pose): boolean {
  if (!a) return false;
  return (
    samePt(a.head, b.head) &&
    samePt(a.neck, b.neck) &&
    samePt(a.hip, b.hip) &&
    samePt(a.handF, b.handF) &&
    samePt(a.handB, b.handB) &&
    samePt(a.footF, b.footF) &&
    samePt(a.footB, b.footB) &&
    a.elbowF === b.elbowF &&
    a.elbowB === b.elbowB &&
    a.kneeF === b.kneeF &&
    a.kneeB === b.kneeB &&
    a.lean === b.lean &&
    a.down === b.down
  );
}

/** The non-pose half of a fighter's look; everything else `paintFighter` reads. */
export interface FigureStyle {
  build: Build;
  color: number;
  dark: number;
  inBlock: boolean;
  strike: { x: number; y: number; w: number; h: number; kick: boolean; base: number } | null;
}

/** Equality of the colours, build and strike glow a figure is drawn with. */
export function sameStyle(a: FigureStyle | null | undefined, b: FigureStyle): boolean {
  if (!a) return false;
  if (a.color !== b.color || a.dark !== b.dark || a.inBlock !== b.inBlock) return false;
  if (
    a.build.limb !== b.build.limb ||
    a.build.torso !== b.build.torso ||
    a.build.headR !== b.build.headR ||
    a.build.shoulder !== b.build.shoulder
  ) return false;
  const x = a.strike;
  const y = b.strike;
  if (x === null || y === null) return x === y;
  return x.x === y.x && x.y === y.y && x.w === y.w && x.h === y.h && x.kick === y.kick && x.base === y.base;
}

/**
 * Idle-layer gating for the afterimage, projectile and FX `Graphics`.
 *
 * These three layers are rebuilt from scratch on the same display-rate ticker as the figures, and
 * for most of a match all three are empty: no fireball is out, nobody is moving fast enough to
 * leave a ghost, and no hit has thrown sparks. `Graphics.clear()` on an already-empty layer still
 * dirties it and costs a batch rebuild, so an empty layer that was empty last frame is left alone.
 *
 * The `wasEmpty` half is what makes this safe: the frame a layer drains it is still cleared once,
 * so nothing stale can survive on screen.
 */
export function needsRepaint(nowEmpty: boolean, wasEmpty: boolean): boolean {
  return !nowEmpty || !wasEmpty;
}
