/**
 * Motion preference.
 *
 * The game leans on motion for feel: screen shake on every hit, a white impact flash, a scale-and-
 * fade between screens, a pulsing super-ready badge. That reads as juice to most players and as
 * nausea to some, and until now the only thing honouring the OS "reduce motion" switch was one CSS
 * rule on the super badge. This module is the pure part of the setting: the three-way preference,
 * how it resolves against the OS, and the multipliers the renderer and the screen transition use.
 *
 * Cosmetic only - nothing here reaches the sim, so a reduced-motion player fights the same match.
 */

export const MOTION_PREFS = ['auto', 'full', 'reduced'] as const;
export type MotionPref = (typeof MOTION_PREFS)[number];

/** `auto` follows the OS; the explicit values override it in both directions. */
export function resolveMotion(pref: MotionPref, systemReduced: boolean): boolean {
  return pref === 'auto' ? systemReduced : pref === 'reduced';
}

/** Next value in the auto -> full -> reduced cycle (dir 1) or backwards (dir -1). */
export function nextMotion(pref: MotionPref, dir: -1 | 1 = 1): MotionPref {
  const i = MOTION_PREFS.indexOf(pref);
  return MOTION_PREFS[(i + MOTION_PREFS.length + dir) % MOTION_PREFS.length]!;
}

export function motionLabel(pref: MotionPref, systemReduced: boolean): string {
  return pref === 'auto' ? `AUTO (${systemReduced ? 'REDUCED' : 'FULL'})` : pref.toUpperCase();
}

/**
 * Screen-shake amplitude multiplier. Reduced motion kills the camera kick outright rather than
 * softening it: a small shake is still the whole viewport moving, which is exactly what triggers
 * motion sensitivity. The hit still lands - hitstop, sparks and the sound all stay.
 */
export function shakeScale(reduced: boolean): number {
  return reduced ? 0 : 1;
}

/** Full-screen impact flash alpha multiplier: dimmed, not removed, so a KO still registers. */
export function flashScale(reduced: boolean): number {
  return reduced ? 0.25 : 1;
}

/** Screen transition: a plain short cross-fade with no zoom when motion is reduced. */
export function screenTransition(reduced: boolean): { duration: number; scaleIn: number; scaleOut: number } {
  return reduced ? { duration: 0.12, scaleIn: 1, scaleOut: 1 } : { duration: 0.25, scaleIn: 1.02, scaleOut: 0.98 };
}

/** Does the OS ask for reduced motion right now? False anywhere `matchMedia` is unavailable. */
export function systemReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
}

/**
 * Resolved value for the frame loop.
 *
 * The renderer runs on a Pixi ticker outside React and the Arena is constructed once per fight, so
 * it reads the current answer from here instead of taking a prop it could never see change. App
 * owns the writes (on mount, on an OS change, and on a Settings bump).
 */
let reduced = false;

export function reducedMotion(): boolean {
  return reduced;
}

/** Store the resolved value and mirror it onto `<html data-motion>` for the CSS rules and tests. */
export function applyReducedMotion(v: boolean): boolean {
  reduced = v;
  if (typeof document !== 'undefined') document.documentElement.dataset['motion'] = v ? 'reduced' : 'full';
  return v;
}
