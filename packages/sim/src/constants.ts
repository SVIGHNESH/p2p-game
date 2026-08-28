import { fp } from './fixed.js';

export const TICK_RATE = 60;
export const ROUND_SECONDS = 99;
export const ROUND_FRAMES = ROUND_SECONDS * TICK_RATE;
export const ROUNDS_TO_WIN = 2;
export const PRE_ROUND_FRAMES = 120;
export const ROUND_END_FRAMES = 150;
// KO slow-mo: for the first N RoundEnd frames after a KO the world only advances on even phase frames (half speed).
export const KO_SLOWMO_FRAMES = 60;

export const STAGE_WIDTH = fp(1280);
export const STAGE_LEFT = fp(40);
export const STAGE_RIGHT = STAGE_WIDTH - fp(40);
export const FLOOR_Y = 0;
export const P1_START_X = fp(400);
export const P2_START_X = fp(880);

export const GRAVITY = fp(0.6);
export const JUGGLE_GRAVITY_STEP = 1; // +1/64 px per extra airborne hit
export const MAX_FALL = fp(20);

export const MAX_HP = 1000;
export const HITSTOP_HIT = 6;
export const HITSTOP_BLOCK = 3;
export const THROW_TECH_WINDOW = 8;
export const THROW_RANGE = fp(70);
export const CANCEL_LOCKOUT = 0;
export const INPUT_BUFFER = 4;
/** A fresh LP/RP press counts as a throw tech for this many frames after it happened. */
export const TECH_BUFFER = 4;
/** Frames allowed between the two taps of a double-tap dash. */
export const TAP_WINDOW = 10;
/** Frames of direction history a motion input (e.g. down, downforward, forward) may span. */
export const MOTION_WINDOW = 24;

/** Damage scaling by combo hit index (0-based), percent. */
export const SCALING = [100, 80, 70, 60, 50] as const;
export const SCALING_FLOOR = 50;

/** Documented ranges (see SPEC 3.3): positions < 2^20, velocities < 2^12. */
export const MAX_POS = 1 << 20;
export const MAX_VEL = 1 << 12;
