/**
 * Ground shadow under a fighter.
 *
 * The shadow is an ellipse pinned to the floor line: it shrinks and fades as the fighter rises, so
 * a jump reads as height rather than as the figure sliding up the screen.
 *
 * It lives in its own Graphics rather than inside the figure's, because the figure's horizontal
 * scale is the facing turn (see turn.ts): a body mid-turn is drawn as little as 8% wide, and a
 * shadow riding that transform would pinch to a sliver on the ground and snap back every time the
 * fighters cross over. The shadow has no facing, so it is drawn unscaled at the same interpolated
 * position.
 *
 * Pure and cosmetic.
 */

/** Half-width of the shadow with the fighter stood on the floor. */
export const SHADOW_RX = 34;
/** Half-height; the shadow never changes its flatness, only its width and opacity. */
export const SHADOW_RY = 8;
/** Opacity with the fighter stood on the floor. */
export const SHADOW_ALPHA = 0.5;

export interface ShadowShape {
  /** Horizontal radius. */
  rx: number;
  ry: number;
  alpha: number;
}

/**
 * Shadow for a fighter `air` logical pixels above the floor. Negative heights (a figure drawn a
 * shade below the floor line during an interpolated landing) are treated as grounded.
 */
export function groundShadow(air: number): ShadowShape {
  const h = Number.isFinite(air) && air > 0 ? air : 0;
  return {
    rx: SHADOW_RX - Math.min(18, h * 0.08),
    ry: SHADOW_RY,
    alpha: SHADOW_ALPHA - Math.min(0.3, h * 0.002),
  };
}
