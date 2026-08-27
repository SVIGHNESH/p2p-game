/**
 * Frame-rate independent stepping for the purely cosmetic renderer effects: impact sparks, the
 * white KO flash and the round banner's punch-in.
 *
 * Pixi's `ticker.deltaTime` is already normalised so 1.0 means "one 60 Hz frame", so terms that
 * multiply by it (velocity, life countdown) are refresh-rate safe. The ones that do NOT are the
 * per-frame constants: an exponential drag applied as `vx *= 0.92` once per rendered frame bleeds
 * off 2.4x faster on a 144 Hz monitor than on a 60 Hz one, and the same holds for the banner's
 * `+= (target - cur) * k` ease. Both are raised to the power of `dt` here so a given wall-clock
 * span produces the same result at any refresh rate.
 */

export interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Remaining life, counted down in 60 Hz frames. */
  life: number;
  max: number;
  color: number;
  size: number;
}

/** Horizontal drag retained per 60 Hz frame. */
export const SPARK_DRAG = 0.92;
/** Downward acceleration per 60 Hz frame. */
export const SPARK_GRAVITY = 0.5;
/** Fraction of the remaining banner scale error closed per 60 Hz frame. */
export const BANNER_EASE = 0.25;
/** KO flash alpha bled off per 60 Hz frame. */
export const FLASH_DECAY = 0.08;
/**
 * Largest delta a cosmetic step will honour, in 60 Hz frames (~200 ms). Returning from a
 * backgrounded tab hands the ticker one enormous delta; without a clamp the sparks teleport
 * off-screen in a single visible frame instead of simply being gone.
 */
export const MAX_DELTA = 12;

/** Clamp a raw `ticker.deltaTime` into the range the cosmetic steppers are stable over. */
export function clampDelta(dt: number): number {
  if (!Number.isFinite(dt) || dt <= 0) return 0;
  return Math.min(dt, MAX_DELTA);
}

/**
 * Advance every spark by `dt` 60 Hz frames and drop the dead ones. Mutates in place (this runs on
 * every display frame) and returns the survivors.
 */
export function stepSparks(sparks: Spark[], dt: number): Spark[] {
  const drag = Math.pow(SPARK_DRAG, dt);
  const alive: Spark[] = [];
  for (const sp of sparks) {
    sp.x += sp.vx * dt;
    sp.y += sp.vy * dt;
    sp.vy += SPARK_GRAVITY * dt;
    sp.vx *= drag;
    sp.life -= dt;
    if (sp.life > 0) alive.push(sp);
  }
  return alive;
}

/** Remaining KO-flash alpha after `dt` 60 Hz frames. */
export function stepFlash(flash: number, dt: number): number {
  return Math.max(0, flash - dt * FLASH_DECAY);
}

/**
 * Ease the banner's scale toward 1 over `dt` 60 Hz frames. The per-frame form is
 * `sc += (1 - sc) * BANNER_EASE`; compounding it over dt keeps the punch-in the same length at any
 * refresh rate and, unlike the linear `* dt` approximation, can never overshoot past 1.
 */
export function stepBannerScale(scale: number, dt: number): number {
  return 1 - (1 - scale) * Math.pow(1 - BANNER_EASE, dt);
}
