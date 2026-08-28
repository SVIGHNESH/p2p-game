/**
 * State layout for the single Int32Array.
 * Offsets are stable; bump STATE_VERSION when changing.
 */
export const STATE_VERSION = 1;

// --- global block ---
export const S_FRAME = 0;
export const S_RNG = 1;
export const S_ROUND = 2; // current round index (0-based)
export const S_TIMER = 3; // frames remaining in round
export const S_PHASE = 4; // Phase enum
export const S_PHASE_T = 5; // frames spent in current phase
export const S_P1_WINS = 6;
export const S_P2_WINS = 7;
export const S_WINNER = 8; // -1 none, 0 p1, 1 p2, 2 draw (round)
export const S_MATCH_WINNER = 9; // -1 none, 0, 1
export const S_HITSTOP = 10; // global freeze frames remaining
export const S_SUDDEN = 11; // 1 if current round is sudden death
export const S_KO_SLOWMO = 12; // 1 while the current RoundEnd was caused by a KO (drives half-speed slow-mo)
export const GLOBAL_SIZE = 16;

// --- per-player block ---
export const P_X = 0;
export const P_Y = 1; // >= 0, 0 = ground
export const P_VX = 2;
export const P_VY = 3;
export const P_FACING = 4; // 1 = faces right, -1 = faces left
export const P_HP = 5;
export const P_STATE = 6; // PState enum
export const P_STATE_T = 7; // frames in state
export const P_MOVE = 8; // move index into character moves, -1 none
export const P_HITSTUN = 9;
export const P_BLOCKSTUN = 10;
export const P_KNOCKDOWN = 11; // 1 while knocked down
export const P_COMBO = 12; // hits in current combo landed ON this player
export const P_AIR_HITS = 13; // airborne hits taken this juggle
export const P_PREV_IN = 14; // previous frame input bitmask
export const P_HIT_DONE = 15; // 1 once current move has connected (one hit per move)
export const P_CHAR = 16; // character index
export const P_THROW_T = 17; // throw tech window countdown
export const P_THROW_BTN = 18; // button that initiated the throw (for tech)
export const P_LAST_CANCEL = 19; // frame of last cancel (prevents infinite cancel chains)
export const P_CROUCH = 20; // 1 if crouching
export const P_BUF_MOVE = 21; // buffered move index during recovery, -1 none
export const P_BUF_T = 22; // buffer lifetime
export const P_TAP_DIR = 23; // last tapped relative dir (1 fwd, -1 back) for double-tap dash
export const P_TAP_T = 24; // frames left to accept the second tap
// Relative-direction history for motion inputs: one nibble per frame (relDir bits), newest in the low nibble of
// P_DIR_HIST0, oldest in the high nibble of P_DIR_HIST2 (MOTION_WINDOW = 24 frames). Cleared when a move starts.
export const P_DIR_HIST0 = 25;
export const P_DIR_HIST1 = 26;
export const P_DIR_HIST2 = 27;
export const P_TECH_BUF = 28; // frames left in which a recent LP/RP press still counts as a throw tech
export const P_DASH_BUF = 29; // buffered double-tap dash direction (1 fwd, -1 back, 0 none)
export const P_DASH_BUF_T = 30; // frames left to consume the buffered dash
export const P_JUMP_BUF = 31; // frames left to consume a buffered up-press (jump)
export const PLAYER_SIZE = 32;

export const P1_BASE = GLOBAL_SIZE;
export const P2_BASE = GLOBAL_SIZE + PLAYER_SIZE;

// --- projectiles ---
export const MAX_PROJ = 8;
export const PR_ACTIVE = 0;
export const PR_OWNER = 1;
export const PR_X = 2;
export const PR_Y = 3;
export const PR_VX = 4;
export const PR_LIFE = 5;
export const PR_MOVE = 6; // move index that spawned it (for hit data)
export const PROJ_SIZE = 8;
export const PROJ_BASE = GLOBAL_SIZE + PLAYER_SIZE * 2;

export const STATE_SIZE = PROJ_BASE + MAX_PROJ * PROJ_SIZE;

export function pbase(p: 0 | 1): number {
  return p === 0 ? P1_BASE : P2_BASE;
}

export const enum Phase {
  PreRound = 0, // "Round N / Fight" intro, inputs ignored
  Fight = 1,
  RoundEnd = 2, // KO slow-mo / time over
  MatchEnd = 3,
}

export const enum PState {
  Idle = 0,
  Walk = 1,
  Crouch = 2,
  Jump = 3,
  Attack = 4,
  Hitstun = 5,
  Blockstun = 6,
  Knockdown = 7,
  Getup = 8,
  Dash = 9,
  Backdash = 10,
  Throwing = 11,
  Thrown = 12,
  KO = 13,
  Win = 14,
}
