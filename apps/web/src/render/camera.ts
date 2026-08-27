/**
 * Dynamic fight camera.
 *
 * The view used to be nailed to the stage: only the parallax backdrop reacted to where the
 * fighters were. That reads flat, and at point-blank range the two figures occupy a third of a
 * 1280 px view. The camera here pans to the midpoint of the fighters and pushes in when they are
 * close, which is what every arcade fighter does and what makes the action feel like it is being
 * followed rather than watched.
 *
 * Everything is pure and cosmetic - the sim never sees it, so rollback and replay determinism are
 * unaffected. The zoom is clamped so the camera can never show past the stage bounds.
 */

/** Never zooms out past the authored stage framing. */
export const MIN_ZOOM = 1;
/** Tightest push-in, kept mild so the pose figures do not read as blurry upscaled art. */
export const MAX_ZOOM = 1.25;
/** Breathing room (logical px) kept on the outside of each fighter when choosing the zoom. */
export const CAM_PAD = 270;

/** Zoom that fits `spread` px of fighter separation plus padding into a `viewW` wide view. */
export function zoomFor(spread: number, viewW: number): number {
  const needed = Math.max(1, Math.abs(spread) + CAM_PAD * 2);
  const z = viewW / needed;
  return z < MIN_ZOOM ? MIN_ZOOM : z > MAX_ZOOM ? MAX_ZOOM : z;
}

/** Camera x clamped so the visible slice at `zoom` stays inside `[0, viewW]`. */
export function clampCamX(x: number, zoom: number, viewW: number): number {
  const half = viewW / (2 * Math.max(zoom, MIN_ZOOM));
  const lo = half;
  const hi = viewW - half;
  if (hi <= lo) return viewW / 2;
  return x < lo ? lo : x > hi ? hi : x;
}

export interface CamTarget { x: number; zoom: number }

/** Where the camera wants to be for two fighter x positions (logical px). */
export function cameraTarget(x1: number, x2: number, viewW: number): CamTarget {
  const zoom = zoomFor(x2 - x1, viewW);
  return { x: clampCamX((x1 + x2) / 2, zoom, viewW), zoom };
}

/**
 * One frame of exponential easing towards `target`. Snaps outright once the remainder is below
 * `eps`, so a settled camera stops writing sub-pixel jitter into the transform every frame.
 */
export function approach(cur: number, target: number, k: number, eps: number): number {
  const next = cur + (target - cur) * k;
  return Math.abs(target - next) < eps ? target : next;
}
