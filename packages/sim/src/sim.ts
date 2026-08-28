import type { Character, Move, Rect } from './character.js';
import { moveTotal } from './character.js';
import * as C from './constants.js';
import type { EventSink, SimEventType } from './events.js';
import { FP_ONE, fp, iabs, iclamp, idiv, imul, isign, xorshift32 } from './fixed.js';
import * as I from './input.js';
import * as L from './layout.js';
import { Phase, PState } from './layout.js';

export type Inputs = readonly [number, number];
export type Chars = readonly [Character, Character];

const noop: EventSink = () => {};

export function createState(seed: number, sudden = false): Int32Array {
  const s = new Int32Array(L.STATE_SIZE);
  s[L.S_RNG] = seed | 0 || 0x9e3779b9;
  s[L.S_WINNER] = -1;
  s[L.S_MATCH_WINNER] = -1;
  s[L.S_SUDDEN] = sudden ? 1 : 0;
  resetRound(s);
  return s;
}

function resetRound(s: Int32Array): void {
  s[L.S_PHASE] = Phase.PreRound;
  s[L.S_PHASE_T] = 0;
  s[L.S_TIMER] = C.ROUND_FRAMES;
  s[L.S_WINNER] = -1;
  s[L.S_HITSTOP] = 0;
  s[L.S_KO_SLOWMO] = 0;
  const hp = s[L.S_SUDDEN] ? idiv(C.MAX_HP, 5) : C.MAX_HP;
  for (let p = 0; p < 2; p++) {
    const b = L.pbase(p as 0 | 1);
    s.fill(0, b, b + L.PLAYER_SIZE);
    s[b + L.P_X] = p === 0 ? C.P1_START_X : C.P2_START_X;
    s[b + L.P_FACING] = p === 0 ? 1 : -1;
    s[b + L.P_HP] = hp;
    s[b + L.P_MOVE] = -1;
    s[b + L.P_BUF_MOVE] = -1;
    s[b + L.P_CHAR] = p;
  }
  for (let i = 0; i < L.MAX_PROJ; i++) s[L.PROJ_BASE + i * L.PROJ_SIZE + L.PR_ACTIVE] = 0;
}

/** Advance the simulation by one tick. Mutates `s` in place. */
export function step(s: Int32Array, inputs: Inputs, chars: Chars, emit: EventSink = noop): void {
  s[L.S_FRAME] = (s[L.S_FRAME]! + 1) | 0;
  const frame = s[L.S_FRAME]!;
  const ev = (type: SimEventType, player: number, data: number, x = 0, y = 0) => emit({ frame, type, player, data, x, y });

  const phase = s[L.S_PHASE];
  s[L.S_PHASE_T] = s[L.S_PHASE_T]! + 1;

  if (phase === Phase.PreRound) {
    if (s[L.S_PHASE_T] === 1) ev('round_start', -1, s[L.S_ROUND]!);
    if (s[L.S_PHASE_T]! >= C.PRE_ROUND_FRAMES) {
      s[L.S_PHASE] = Phase.Fight;
      s[L.S_PHASE_T] = 0;
    }
    recordPrev(s, inputs);
    return;
  }
  if (phase === Phase.MatchEnd) {
    recordPrev(s, inputs);
    return;
  }

  const live = phase === Phase.Fight;
  // KO slow-mo (deterministic, so rollback-safe): half speed for the first KO_SLOWMO_FRAMES of RoundEnd.
  if (!live && s[L.S_KO_SLOWMO] === 1 && s[L.S_PHASE_T]! <= C.KO_SLOWMO_FRAMES && (s[L.S_PHASE_T]! & 1) === 1) {
    recordPrev(s, inputs);
    return;
  }
  // During RoundEnd the loser keeps falling but no new actions happen; feed neutral input.
  const in0 = live ? inputs[0] & I.IN_MASK : 0;
  const in1 = live ? inputs[1] & I.IN_MASK : 0;
  recordDir(s, 0, in0);
  recordDir(s, 1, in1);

  if (s[L.S_HITSTOP]! > 0) {
    s[L.S_HITSTOP] = s[L.S_HITSTOP]! - 1;
    // Let buffered presses register during hitstop so links feel responsive.
    bufferPress(s, 0, in0, chars[0]);
    bufferPress(s, 1, in1, chars[1]);
    recordPrev(s, inputs);
    return;
  }

  updatePlayer(s, 0, in0, chars, ev);
  updatePlayer(s, 1, in1, chars, ev);
  physics(s, 0, chars[0], ev);
  physics(s, 1, chars[1], ev);
  separate(s, chars);
  updateFacing(s);
  resolveThrows(s, chars, ev);
  resolveHits(s, chars, ev);
  updateProjectiles(s, chars, ev);

  if (live) {
    s[L.S_TIMER] = s[L.S_TIMER]! - 1;
    checkRoundEnd(s, ev);
  } else if (phase === Phase.RoundEnd && s[L.S_PHASE_T]! >= C.ROUND_END_FRAMES) {
    advanceRound(s, ev);
  }
  recordPrev(s, inputs);
}

function recordPrev(s: Int32Array, inputs: Inputs): void {
  s[L.P1_BASE + L.P_PREV_IN] = inputs[0] & I.IN_MASK;
  s[L.P2_BASE + L.P_PREV_IN] = inputs[1] & I.IN_MASK;
}

// ---------------------------------------------------------------- helpers

/** Shift this frame's relative direction into the player's 24-frame motion history. */
function recordDir(s: Int32Array, p: 0 | 1, input: number): void {
  const b = L.pbase(p);
  const rel = relDir(input, s[b + L.P_FACING]!);
  const h0 = s[b + L.P_DIR_HIST0]!, h1 = s[b + L.P_DIR_HIST1]!;
  s[b + L.P_DIR_HIST2] = ((s[b + L.P_DIR_HIST2]! << 4) | (h1 >>> 28)) | 0;
  s[b + L.P_DIR_HIST1] = ((h1 << 4) | (h0 >>> 28)) | 0;
  s[b + L.P_DIR_HIST0] = ((h0 << 4) | rel) | 0;
}

function clearDirHistory(s: Int32Array, b: number): void {
  s[b + L.P_DIR_HIST0] = 0; s[b + L.P_DIR_HIST1] = 0; s[b + L.P_DIR_HIST2] = 0;
}

/** Swap the forward and back bits of every nibble in one packed history word. */
function mirrorWord(w: number): number {
  const fwd = w & 0x11111111;
  const back = w & 0x22222222;
  return (((w & ~0x33333333) | (fwd << 1) | (back >>> 1)) | 0);
}

/**
 * Mirror the whole direction history when the player changes which way they face.
 *
 * The history stores directions *relative* to facing, resolved at the frame each one was recorded.
 * A crossup (or a throw, which spins the victim round) therefore invalidates everything already in
 * the buffer: the fwd,fwd of a dash becomes a backdash, and a quarter-circle-forward begun before
 * the flip either fails outright or - worse - reads as the quarter-circle-back move. Mirroring the
 * stored nibbles keeps every entry relative to the side the player is now on, which is what the
 * player sees and what the motion they are halfway through means.
 */
function mirrorDirHistory(s: Int32Array, b: number): void {
  s[b + L.P_DIR_HIST0] = mirrorWord(s[b + L.P_DIR_HIST0]!);
  s[b + L.P_DIR_HIST1] = mirrorWord(s[b + L.P_DIR_HIST1]!);
  s[b + L.P_DIR_HIST2] = mirrorWord(s[b + L.P_DIR_HIST2]!);
}

/** Relative direction recorded `age` frames ago (0 = this frame). */
function dirAt(s: Int32Array, b: number, age: number): number {
  const word = s[b + L.P_DIR_HIST0 + (age >>> 3)]!;
  return (word >>> ((age & 7) * 4)) & 0xf;
}

/**
 * True when the motion's directions appear in order (gaps allowed) within the last MOTION_WINDOW frames,
 * ending with the final direction at or before the current frame. Scanned newest to oldest.
 */
function motionMatches(s: Int32Array, b: number, motion: Move['motion']): boolean {
  let k = motion.length - 1;
  for (let age = 0; age < C.MOTION_WINDOW && k >= 0; age++) {
    if (dirMatches(motion[k]!, dirAt(s, b, age))) k--;
  }
  return k < 0;
}

function isActionableGround(st: number): boolean {
  return st === PState.Idle || st === PState.Walk || st === PState.Crouch;
}

/** Convert absolute input into relative: returns [fwd, back, down, up] booleans as bits 0..3. */
function relDir(input: number, facing: number): number {
  const right = (input & I.IN_RIGHT) !== 0;
  const left = (input & I.IN_LEFT) !== 0;
  const fwd = facing === 1 ? right && !left : left && !right;
  const back = facing === 1 ? left && !right : right && !left;
  const down = (input & I.IN_DOWN) !== 0;
  const up = (input & I.IN_UP) !== 0 && !down;
  return (fwd ? 1 : 0) | (back ? 2 : 0) | (down ? 4 : 0) | (up ? 8 : 0);
}

function dirMatches(moveDir: Move['dir'], rel: number): boolean {
  const fwd = (rel & 1) !== 0, back = (rel & 2) !== 0, down = (rel & 4) !== 0, up = (rel & 8) !== 0;
  switch (moveDir) {
    case 'any': return true;
    case 'neutral': return !fwd && !back && !down && !up;
    case 'forward': return fwd && !down;
    case 'back': return back && !down;
    case 'down': return down && !fwd && !back;
    case 'downforward': return down && fwd;
    case 'downback': return down && back;
    case 'up': return up;
  }
}

function cmdMask(cmd: Move['cmd']): number {
  switch (cmd) {
    case 'LP': return I.IN_LP;
    case 'RP': return I.IN_RP;
    case 'LK': return I.IN_LK;
    case 'RK': return I.IN_RK;
    case 'LP+RP': return I.IN_LP | I.IN_RP;
    case 'LK+RK': return I.IN_LK | I.IN_RK;
  }
}

const dirSpecificity: Record<Move['dir'], number> = { any: 0, neutral: 1, up: 2, forward: 2, back: 2, down: 2, downforward: 3, downback: 3 };

/**
 * Find the best move for the freshly pressed buttons. Multi-button moves win over singles,
 * more specific directions win over neutral. Returns move index or -1.
 */
function findMove(s: Int32Array, p: 0 | 1, input: number, ch: Character, air: boolean, cancelFrom: Move | null): number {
  const b = L.pbase(p);
  const prev = s[b + L.P_PREV_IN]!;
  const pressed = input & ~prev & (I.IN_LP | I.IN_RP | I.IN_LK | I.IN_RK);
  if (pressed === 0) return -1;
  const rel = relDir(input, s[b + L.P_FACING]!);
  const hp = s[b + L.P_HP]!;
  let best = -1, bestScore = -1;
  for (let i = 0; i < ch.moves.length; i++) {
    const m = ch.moves[i]!;
    if (air ? !m.air : !m.ground) continue;
    const mask = cmdMask(m.cmd);
    // All required buttons held, at least one freshly pressed this frame.
    if ((input & mask) !== mask || (pressed & mask) === 0) continue;
    if (!dirMatches(m.dir, rel)) continue;
    if (m.requiresHpBelowPct !== undefined && hp * 100 > C.MAX_HP * m.requiresHpBelowPct) continue;
    if (cancelFrom && !cancelFrom.cancelInto.includes(m.name)) continue;
    if (m.motion.length > 0 && !motionMatches(s, b, m.motion)) continue;
    const buttons = mask === I.IN_LP || mask === I.IN_RP || mask === I.IN_LK || mask === I.IN_RK ? 1 : 2;
    // Motions outrank any plain direction so a special never loses to the normal on the same button.
    const score = buttons * 10 + dirSpecificity[m.dir] + m.motion.length * 4;
    if (score > bestScore) { bestScore = score; best = i; }
  }
  return best;
}

function startMove(s: Int32Array, p: 0 | 1, idx: number): void {
  const b = L.pbase(p);
  s[b + L.P_STATE] = PState.Attack;
  s[b + L.P_STATE_T] = 0;
  s[b + L.P_MOVE] = idx;
  s[b + L.P_HIT_DONE] = 0;
  s[b + L.P_BUF_MOVE] = -1;
  s[b + L.P_BUF_T] = 0;
  s[b + L.P_CROUCH] = 0;
  clearDirHistory(s, b); // one motion = one special
}

// P_BUF_MOVE sentinel: a buffered throw has no move index of its own.
const BUF_THROW = -2;

function bufferPress(s: Int32Array, p: 0 | 1, input: number, ch: Character): void {
  const b = L.pbase(p);
  const st = s[b + L.P_STATE]!;
  if (st === PState.Attack || st === PState.Blockstun || st === PState.Hitstun || st === PState.Knockdown ||
      st === PState.Getup || st === PState.Dash || st === PState.Backdash || st === PState.Jump) {
    const prev = s[b + L.P_PREV_IN]!;
    const pressed = input & ~prev;
    // Throw outranks a normal, same as in grounded neutral.
    if ((input & I.IN_LP) && (input & I.IN_RP) && (pressed & (I.IN_LP | I.IN_RP)) && !(input & I.IN_DOWN)) {
      s[b + L.P_BUF_MOVE] = BUF_THROW; s[b + L.P_BUF_T] = C.INPUT_BUFFER;
    } else {
      const idx = findMove(s, p, input, ch, false, null);
      if (idx >= 0) { s[b + L.P_BUF_MOVE] = idx; s[b + L.P_BUF_T] = C.INPUT_BUFFER; }
    }
  }
  if (s[b + L.P_BUF_T]! > 0) s[b + L.P_BUF_T] = s[b + L.P_BUF_T]! - 1;
  else s[b + L.P_BUF_MOVE] = -1;
}

function bufferReady(s: Int32Array, b: number): boolean {
  return s[b + L.P_BUF_MOVE]! !== -1 && s[b + L.P_BUF_T]! > 0;
}

/** Start whatever the buffer holds - a move, or a throw via the BUF_THROW sentinel. Grounded only. */
function startBuffered(s: Int32Array, p: 0 | 1): void {
  const b = L.pbase(p);
  const idx = s[b + L.P_BUF_MOVE]!;
  if (idx === BUF_THROW) {
    s[b + L.P_STATE] = PState.Throwing; s[b + L.P_STATE_T] = 0; s[b + L.P_VX] = 0; s[b + L.P_CROUCH] = 0;
    s[b + L.P_BUF_MOVE] = -1; s[b + L.P_BUF_T] = 0;
    return;
  }
  startMove(s, p, idx);
}

/**
 * Record forward/back taps and complete double-taps into the dash buffer. Runs every frame in every
 * state; the grounded-neutral block is what actually consumes the buffer (same frame, when actionable).
 */
function trackDashTaps(s: Int32Array, b: number, input: number, facing: number): void {
  const pressedDirs = relDir(input & ~s[b + L.P_PREV_IN]!, facing);
  let dir = 0;
  if (pressedDirs & 1) dir = 1;
  else if (pressedDirs & 2) dir = -1;
  if (dir !== 0) {
    if (s[b + L.P_TAP_DIR] === dir && s[b + L.P_TAP_T]! > 0) {
      s[b + L.P_DASH_BUF] = dir; s[b + L.P_DASH_BUF_T] = C.INPUT_BUFFER; s[b + L.P_TAP_T] = 0;
      return;
    }
    s[b + L.P_TAP_DIR] = dir; s[b + L.P_TAP_T] = C.TAP_WINDOW;
  }
  if (s[b + L.P_DASH_BUF_T]! > 0) s[b + L.P_DASH_BUF_T] = s[b + L.P_DASH_BUF_T]! - 1;
  else s[b + L.P_DASH_BUF] = 0;
}

function clearDashBuf(s: Int32Array, b: number): void {
  s[b + L.P_DASH_BUF] = 0; s[b + L.P_DASH_BUF_T] = 0;
}

function setIdle(s: Int32Array, b: number): void {
  s[b + L.P_STATE] = PState.Idle;
  s[b + L.P_STATE_T] = 0;
  s[b + L.P_MOVE] = -1;
  s[b + L.P_VX] = 0;
}

// ---------------------------------------------------------------- player update

function updatePlayer(s: Int32Array, p: 0 | 1, input: number, chars: Chars, ev: (t: SimEventType, p: number, d: number, x?: number, y?: number) => void): void {
  const b = L.pbase(p);
  const ch = chars[p]!;
  const st = s[b + L.P_STATE]!;
  const t = (s[b + L.P_STATE_T] = s[b + L.P_STATE_T]! + 1);
  const facing = s[b + L.P_FACING]!;
  const rel = relDir(input, facing);
  const fwd = (rel & 1) !== 0, back = (rel & 2) !== 0, down = (rel & 4) !== 0, up = (rel & 8) !== 0;
  const airborne = s[b + L.P_Y]! > 0 || s[b + L.P_VY]! > 0;
  const x = s[b + L.P_X]!, y = s[b + L.P_Y]!;

  // Tap timer for dashes
  if (s[b + L.P_TAP_T]! > 0) s[b + L.P_TAP_T] = s[b + L.P_TAP_T]! - 1;

  // Double-tap detection runs in every state, so a dash tapped during recovery, blockstun or a jump
  // is remembered and consumed on the first actionable frame instead of being thrown away.
  trackDashTaps(s, b, input, facing);

  // Jump buffering: a fresh up-press in any state is remembered, so an up tapped and released during
  // recovery, blockstun or landing still jumps on the first actionable frame.
  if ((relDir(input & ~s[b + L.P_PREV_IN]!, facing) & 8) !== 0) s[b + L.P_JUMP_BUF] = C.INPUT_BUFFER;
  else if (s[b + L.P_JUMP_BUF]! > 0) s[b + L.P_JUMP_BUF] = s[b + L.P_JUMP_BUF]! - 1;

  // Throw-tech leniency: a fresh punch press stays valid for a few frames, so a punch thrown out
  // just before being grabbed still techs even though the button is held by the time Thrown starts.
  if ((input & ~s[b + L.P_PREV_IN]!) & (I.IN_LP | I.IN_RP)) s[b + L.P_TECH_BUF] = C.TECH_BUFFER;
  else if (s[b + L.P_TECH_BUF]! > 0) s[b + L.P_TECH_BUF] = s[b + L.P_TECH_BUF]! - 1;

  switch (st) {
    case PState.KO:
    case PState.Win:
      s[b + L.P_VX] = 0;
      return;

    case PState.Hitstun: {
      bufferPress(s, p, input, ch);
      if (airborne) {
        // Air hitstun lasts until landing; handled in physics().
        return;
      }
      if (t >= s[b + L.P_HITSTUN]!) { setIdle(s, b); s[b + L.P_COMBO] = 0; s[b + L.P_AIR_HITS] = 0; }
      else s[b + L.P_VX] = idiv(imul(s[b + L.P_VX]!, 7), 8);
      return;
    }
    case PState.Blockstun: {
      if (t >= s[b + L.P_BLOCKSTUN]!) { setIdle(s, b); if (down) s[b + L.P_STATE] = PState.Crouch; }
      else s[b + L.P_VX] = idiv(imul(s[b + L.P_VX]!, 7), 8);
      bufferPress(s, p, input, ch);
      return;
    }
    case PState.Knockdown: {
      bufferPress(s, p, input, ch);
      s[b + L.P_VX] = idiv(imul(s[b + L.P_VX]!, 3), 4);
      if (t >= 30 && !airborne) { s[b + L.P_STATE] = PState.Getup; s[b + L.P_STATE_T] = 0; s[b + L.P_COMBO] = 0; s[b + L.P_AIR_HITS] = 0; }
      return;
    }
    case PState.Getup: {
      s[b + L.P_VX] = 0;
      if (t >= 18) setIdle(s, b);
      bufferPress(s, p, input, ch);
      return;
    }
    case PState.Thrown: {
      s[b + L.P_VX] = 0;
      // Tech window: press LP or RP.
      const prev = s[b + L.P_PREV_IN]!;
      const pressed = input & ~prev;
      if (s[b + L.P_THROW_T]! > 0) {
        s[b + L.P_THROW_T] = s[b + L.P_THROW_T]! - 1;
        if ((pressed & (I.IN_LP | I.IN_RP)) || s[b + L.P_TECH_BUF]! > 0) {
          // Tech: both players pushed apart, no damage.
          const ob = L.pbase(p === 0 ? 1 : 0);
          setIdle(s, b); setIdle(s, ob);
          s[b + L.P_TECH_BUF] = 0;
          s[b + L.P_VX] = -facing * fp(6);
          s[ob + L.P_VX] = facing * fp(6);
          s[L.S_HITSTOP] = 8;
          ev('tech', p, 0, x, y);
        }
      }
      return;
    }
    case PState.Throwing: {
      s[b + L.P_VX] = 0;
      const ob = L.pbase(p === 0 ? 1 : 0);
      const victimThrown = s[ob + L.P_STATE] === PState.Thrown;
      if (victimThrown) {
        // Holding the victim; when their tech window closes, execute the throw.
        if (s[ob + L.P_THROW_T] === 0) {
          const dmg = ch.throwDamage;
          s[ob + L.P_HP] = Math.max(0, s[ob + L.P_HP]! - dmg);
          s[ob + L.P_STATE] = PState.Knockdown; s[ob + L.P_STATE_T] = 0;
          s[ob + L.P_VX] = facing * fp(8);
          s[ob + L.P_VY] = fp(6);
          s[ob + L.P_Y] = 1;
          s[ob + L.P_COMBO] = 1;
          s[L.S_HITSTOP] = 10;
          ev('hit', p, dmg, s[ob + L.P_X]!, s[ob + L.P_Y]! + fp(80));
          s[b + L.P_STATE] = PState.Attack; s[b + L.P_STATE_T] = 0; s[b + L.P_MOVE] = -1; s[b + L.P_HIT_DONE] = 1;
          s[b + L.P_THROW_T] = ch.throwRecovery; // reuse as recovery length for move -1
        }
        return;
      }
      if (t >= ch.throwStartup) {
        // Attempt grab this frame (resolved in resolveThrows); after the active frame, whiff into recovery.
        if (t > ch.throwStartup + 2) {
          s[b + L.P_STATE] = PState.Attack; s[b + L.P_STATE_T] = 0; s[b + L.P_MOVE] = -1; s[b + L.P_HIT_DONE] = 0;
          s[b + L.P_THROW_T] = ch.throwRecovery;
          ev('whiff', p, -1, x, y);
        }
      }
      return;
    }
    case PState.Dash:
    case PState.Backdash: {
      const frames = st === PState.Dash ? ch.dashFrames : ch.backdashFrames;
      const speed = st === PState.Dash ? ch.dashSpeed : ch.backdashSpeed;
      const dir = st === PState.Dash ? facing : -facing;
      // Ease out over the dash.
      s[b + L.P_VX] = imul(dir, idiv(imul(fp(speed), frames - t + 1), frames));
      // Dash cancel into attack (rushdown feel)
      const idx = findMove(s, p, input, ch, false, null);
      if (idx >= 0 && st === PState.Dash) { startMove(s, p, idx); s[b + L.P_VX] = 0; return; }
      if (t >= frames) setIdle(s, b);
      bufferPress(s, p, input, ch);
      return;
    }
    case PState.Attack: {
      const mi = s[b + L.P_MOVE]!;
      if (mi < 0) {
        // Throw recovery (no move data).
        s[b + L.P_VX] = 0;
        if (t >= s[b + L.P_THROW_T]!) setIdle(s, b);
        bufferPress(s, p, input, ch);
        return;
      }
      const m = ch.moves[mi]!;
      const total = moveTotal(m);
      if (airborne) {
        // Air moves: end on landing (physics) or naturally.
        if (t >= total) { s[b + L.P_STATE] = PState.Jump; s[b + L.P_STATE_T] = 0; s[b + L.P_MOVE] = -1; }
        // A ground button pressed on the way down fires on the first grounded frame.
        bufferPress(s, p, input, ch);
        return;
      }
      // Advance during startup
      if (t <= m.startup && m.advance) s[b + L.P_VX] = imul(facing, idiv(fp(m.advance), m.startup));
      else s[b + L.P_VX] = idiv(imul(s[b + L.P_VX]!, 3), 4);
      // Cancel window (only after connecting - hit or block)
      if (m.cancelWindow && s[b + L.P_HIT_DONE] && t >= m.cancelWindow[0] && t <= m.cancelWindow[1]) {
        const idx = findMove(s, p, input, ch, false, m);
        if (idx >= 0) { startMove(s, p, idx); return; }
        // A cancel pressed a few frames before the window opened is still held by now, so findMove
        // (which needs a fresh press) misses it. Honour the buffer instead of making it whiff late.
        const buf = s[b + L.P_BUF_MOVE]!;
        if (bufferReady(s, b) && buf >= 0 && m.cancelInto.includes(ch.moves[buf]!.name)) {
          startMove(s, p, buf); return;
        }
      }
      if (t >= total) {
        if (!s[b + L.P_HIT_DONE]) ev('whiff', p, mi, x, y);
        setIdle(s, b);
        if (bufferReady(s, b)) startBuffered(s, p);
        return;
      }
      bufferPress(s, p, input, ch);
      return;
    }
    case PState.Jump: {
      if (!airborne && t > 1) {
        setIdle(s, b);
        break; // fall through to ground handling this frame
      }
      const idx = findMove(s, p, input, ch, true, null);
      if (idx >= 0) { startMove(s, p, idx); return; }
      // No air move for this press: hold it for landing instead of dropping it.
      bufferPress(s, p, input, ch);
      return;
    }
    default:
      break;
  }

  // ---- Grounded neutral: Idle / Walk / Crouch ----
  const prev = s[b + L.P_PREV_IN]!;

  // Throw: LP+RP with at least one fresh press, grounded, not crouching.
  {
    const pressed = input & ~prev;
    if ((input & I.IN_LP) && (input & I.IN_RP) && (pressed & (I.IN_LP | I.IN_RP)) && !down) {
      s[b + L.P_STATE] = PState.Throwing; s[b + L.P_STATE_T] = 0; s[b + L.P_VX] = 0; s[b + L.P_CROUCH] = 0;
      return;
    }
  }

  // Buffered move fires first.
  if (bufferReady(s, b)) { startBuffered(s, p); return; }
  const idx = findMove(s, p, input, ch, false, null);
  if (idx >= 0) { startMove(s, p, idx); return; }

  // Double-tap dash: trackDashTaps has already detected the second tap (this frame or a few frames
  // ago, while the player was still in recovery), so here we only consume it.
  {
    const dashDir = s[b + L.P_DASH_BUF]!;
    if (dashDir !== 0 && s[b + L.P_DASH_BUF_T]! > 0) {
      s[b + L.P_STATE] = dashDir === 1 ? PState.Dash : PState.Backdash;
      s[b + L.P_STATE_T] = 0; s[b + L.P_CROUCH] = 0;
      clearDashBuf(s, b);
      ev('dash', p, dashDir, x, y);
      return;
    }
  }

  if (up || s[b + L.P_JUMP_BUF]! > 0) {
    s[b + L.P_JUMP_BUF] = 0;
    s[b + L.P_STATE] = PState.Jump; s[b + L.P_STATE_T] = 0; s[b + L.P_CROUCH] = 0;
    s[b + L.P_VY] = fp(ch.jumpVel);
    s[b + L.P_VX] = fwd ? imul(facing, fp(ch.jumpFwd)) : back ? imul(-facing, fp(ch.jumpFwd)) : 0;
    s[b + L.P_Y] = 1;
    ev('jump', p, 0, x, y);
    return;
  }
  if (down) {
    s[b + L.P_STATE] = PState.Crouch; s[b + L.P_CROUCH] = 1; s[b + L.P_VX] = 0;
    return;
  }
  s[b + L.P_CROUCH] = 0;
  if (fwd) { s[b + L.P_STATE] = PState.Walk; s[b + L.P_VX] = imul(facing, fp(ch.walkSpeed)); }
  else if (back) { s[b + L.P_STATE] = PState.Walk; s[b + L.P_VX] = imul(-facing, fp(ch.backSpeed)); }
  else { s[b + L.P_STATE] = PState.Idle; s[b + L.P_VX] = 0; }
}

// ---------------------------------------------------------------- physics

function physics(s: Int32Array, p: 0 | 1, ch: Character, ev: (t: SimEventType, p: number, d: number, x?: number, y?: number) => void): void {
  const b = L.pbase(p);
  const st = s[b + L.P_STATE]!;
  let vx = iclamp(s[b + L.P_VX]!, -C.MAX_VEL * FP_ONE, C.MAX_VEL * FP_ONE);
  let vy = s[b + L.P_VY]!;
  let x = s[b + L.P_X]!, y = s[b + L.P_Y]!;
  const wasAir = y > 0;
  if (wasAir) {
    const g = C.GRAVITY + imul(s[b + L.P_AIR_HITS]!, C.JUGGLE_GRAVITY_STEP);
    vy = Math.max(vy - g, -C.MAX_FALL);
  }
  x += vx; y += vy;
  if (y <= 0 && wasAir) {
    y = 0; vy = 0;
    ev('land', p, 0, x, 0);
    if (st === PState.Hitstun) {
      // Landing from a juggle = knockdown (hard) or getup.
      s[b + L.P_STATE] = PState.Knockdown; s[b + L.P_STATE_T] = 0; s[b + L.P_VX] = 0;
      vx = 0;
    } else if (st === PState.Jump || st === PState.Attack) {
      // Landing recovery: 4 frames as Getup-lite via Idle state timer.
      s[b + L.P_STATE] = PState.Idle; s[b + L.P_STATE_T] = 0; s[b + L.P_MOVE] = -1; vx = 0;
    } else if (st === PState.KO) {
      vx = 0;
    }
  } else if (y < 0) { y = 0; vy = 0; }
  if (x < C.STAGE_LEFT) { x = C.STAGE_LEFT; if (vx < 0) vx = 0; }
  if (x > C.STAGE_RIGHT) { x = C.STAGE_RIGHT; if (vx > 0) vx = 0; }
  s[b + L.P_X] = x; s[b + L.P_Y] = y; s[b + L.P_VX] = vx; s[b + L.P_VY] = vy;
  void ch;
}

function separate(s: Int32Array, chars: Chars): void {
  const a = L.P1_BASE, d = L.P2_BASE;
  const ha = idiv(fp(chars[0].pushbox.w), 2), hd = idiv(fp(chars[1].pushbox.w), 2);
  // Only push when vertical extents overlap.
  const ya = s[a + L.P_Y]!, yd = s[d + L.P_Y]!;
  const hA = fp(chars[0].pushbox.h), hD = fp(chars[1].pushbox.h);
  if (ya > yd + hD || yd > ya + hA) return;
  const dx = s[d + L.P_X]! - s[a + L.P_X]!;
  const minGap = ha + hd;
  if (iabs(dx) >= minGap) return;
  const sign = dx === 0 ? (s[a + L.P_FACING]! >= 0 ? 1 : -1) : isign(dx);
  const overlap = minGap - iabs(dx);
  const half = idiv(overlap, 2);
  let ax = s[a + L.P_X]! - imul(sign, half);
  let dxp = s[d + L.P_X]! + imul(sign, overlap - half);
  // Wall handling: if one is pinned, push the other the full amount.
  if (ax < C.STAGE_LEFT) { dxp += C.STAGE_LEFT - ax; ax = C.STAGE_LEFT; }
  if (ax > C.STAGE_RIGHT) { dxp -= ax - C.STAGE_RIGHT; ax = C.STAGE_RIGHT; }
  if (dxp < C.STAGE_LEFT) { ax += C.STAGE_LEFT - dxp; dxp = C.STAGE_LEFT; }
  if (dxp > C.STAGE_RIGHT) { ax -= dxp - C.STAGE_RIGHT; dxp = C.STAGE_RIGHT; }
  s[a + L.P_X] = iclamp(ax, C.STAGE_LEFT, C.STAGE_RIGHT);
  s[d + L.P_X] = iclamp(dxp, C.STAGE_LEFT, C.STAGE_RIGHT);
}

function updateFacing(s: Int32Array): void {
  for (let p = 0; p < 2; p++) {
    const b = L.pbase(p as 0 | 1), ob = L.pbase(p === 0 ? 1 : 0);
    const st = s[b + L.P_STATE]!;
    if (s[b + L.P_Y]! > 0) continue; // airborne: never flip
    if (!isActionableGround(st) && st !== PState.Getup) continue;
    const dx = s[ob + L.P_X]! - s[b + L.P_X]!;
    if (dx === 0) continue;
    const next = isign(dx);
    if (next !== s[b + L.P_FACING]!) mirrorDirHistory(s, b);
    s[b + L.P_FACING] = next;
  }
}

// ---------------------------------------------------------------- hits

interface Box { l: number; r: number; b: number; t: number }
const boxA: Box = { l: 0, r: 0, b: 0, t: 0 };
const boxB: Box = { l: 0, r: 0, b: 0, t: 0 };

function worldBox(out: Box, rect: Rect, x: number, y: number, facing: number): void {
  const rx = fp(rect.x), rw = fp(rect.w);
  if (facing === 1) { out.l = x + rx; out.r = x + rx + rw; }
  else { out.l = x - rx - rw; out.r = x - rx; }
  out.b = y + fp(rect.y);
  out.t = out.b + fp(rect.h);
}

function overlaps(a: Box, b: Box): boolean {
  return a.l < b.r && b.l < a.r && a.b < b.t && b.b < a.t;
}

/** Current hurtbox for a player. */
export function hurtbox(s: Int32Array, p: 0 | 1, ch: Character): Rect {
  const b = L.pbase(p);
  if (s[b + L.P_Y]! > 0) return ch.airHurtbox;
  if (s[b + L.P_CROUCH]) return ch.crouchHurtbox;
  const st = s[b + L.P_STATE]!;
  if (st === PState.Knockdown) return { x: ch.crouchHurtbox.x, y: 0, w: ch.crouchHurtbox.w, h: Math.max(1, idiv(ch.crouchHurtbox.h, 2)) };
  return ch.standHurtbox;
}

/** Active hitbox for a player this frame, or null. */
export function activeHitbox(s: Int32Array, p: 0 | 1, ch: Character): Move | null {
  const b = L.pbase(p);
  if (s[b + L.P_STATE] !== PState.Attack) return null;
  const mi = s[b + L.P_MOVE]!;
  if (mi < 0 || s[b + L.P_HIT_DONE]) return null;
  const m = ch.moves[mi]!;
  if (m.projectile) return null;
  const t = s[b + L.P_STATE_T]!;
  if (t > m.startup && t <= m.startup + m.active) return m;
  return null;
}

function scaled(dmg: number, hitIndex: number): number {
  const pct = hitIndex < C.SCALING.length ? C.SCALING[hitIndex]! : C.SCALING_FLOOR;
  return idiv(imul(dmg, pct), 100);
}

function applyHit(s: Int32Array, atk: 0 | 1, m: Move, ev: (t: SimEventType, p: number, d: number, x?: number, y?: number) => void, contactX: number, contactY: number): void {
  const def = atk === 0 ? 1 : 0;
  const a = L.pbase(atk), d = L.pbase(def);
  const facing = s[a + L.P_FACING]!;
  const dst = s[d + L.P_STATE]!;
  const defAir = s[d + L.P_Y]! > 0;
  const defCrouch = s[d + L.P_CROUCH] === 1 || dst === PState.Crouch;
  const defDown = dst === PState.Knockdown || dst === PState.Getup;
  const rel = relDir(s[d + L.P_PREV_IN]!, s[d + L.P_FACING]!);
  const holdingBack = (rel & 2) !== 0;
  const canBlock = !defAir && (isActionableGround(dst) || dst === PState.Blockstun) && holdingBack;

  // Highs whiff on crouchers and knocked-down; knocked-down only hit by lows/mids that reach.
  if (m.level === 'high' && (defCrouch || defDown)) return;
  if (defDown && s[d + L.P_STATE_T]! < 10) return; // brief invuln on the ground

  const blocked = canBlock && ((m.level === 'high') || (m.level === 'mid' && !defCrouch) || (m.level === 'low' && defCrouch));
  s[a + L.P_HIT_DONE] = 1;
  const pb = fp(m.pushback);
  const atWall = (facing === 1 && s[d + L.P_X]! >= C.STAGE_RIGHT) || (facing === -1 && s[d + L.P_X]! <= C.STAGE_LEFT);

  if (blocked) {
    s[d + L.P_STATE] = PState.Blockstun; s[d + L.P_STATE_T] = 0; s[d + L.P_BLOCKSTUN] = m.blockstun;
    s[d + L.P_MOVE] = -1;
    if (atWall) s[a + L.P_VX] = imul(-facing, pb); else s[d + L.P_VX] = imul(facing, pb);
    s[L.S_HITSTOP] = Math.max(s[L.S_HITSTOP]!, C.HITSTOP_BLOCK);
    ev('block', atk, s[a + L.P_MOVE]!, contactX, contactY);
    return;
  }

  const hitIdx = s[d + L.P_COMBO]!;
  const dmg = scaled(m.damage, hitIdx);
  s[d + L.P_HP] = Math.max(0, s[d + L.P_HP]! - dmg);
  s[d + L.P_COMBO] = hitIdx + 1;
  let hitstun = m.hitstun - Math.max(0, hitIdx - 3); // decay after the 4th hit
  if (hitstun < 1) hitstun = 1;
  s[d + L.P_HITSTUN] = hitstun;
  s[d + L.P_MOVE] = -1;
  s[d + L.P_CROUCH] = 0;
  if (defAir || m.launch > 0) {
    // Juggle
    s[d + L.P_STATE] = PState.Hitstun; s[d + L.P_STATE_T] = 0;
    const launch = m.launch > 0 ? fp(m.launch) : fp(5);
    s[d + L.P_VY] = launch;
    if (s[d + L.P_Y]! <= 0) s[d + L.P_Y] = 1;
    s[d + L.P_AIR_HITS] = s[d + L.P_AIR_HITS]! + 1;
    s[d + L.P_VX] = imul(facing, idiv(pb, 2));
  } else if (m.knockdown) {
    s[d + L.P_STATE] = PState.Knockdown; s[d + L.P_STATE_T] = 0;
    s[d + L.P_VX] = imul(facing, pb);
    s[d + L.P_VY] = fp(4); s[d + L.P_Y] = 1;
  } else {
    s[d + L.P_STATE] = PState.Hitstun; s[d + L.P_STATE_T] = 0;
    if (atWall) s[a + L.P_VX] = imul(-facing, pb); else s[d + L.P_VX] = imul(facing, pb);
  }
  s[L.S_HITSTOP] = Math.max(s[L.S_HITSTOP]!, m.hitstop);
  ev('hit', atk, dmg, contactX, contactY);
}

function resolveHits(s: Int32Array, chars: Chars, ev: (t: SimEventType, p: number, d: number, x?: number, y?: number) => void): void {
  // Evaluate both directions from the same pre-hit snapshot so trades are symmetric.
  const m0 = activeHitbox(s, 0, chars[0]);
  const m1 = activeHitbox(s, 1, chars[1]);
  let hit0 = false, hit1 = false;
  let cx0 = 0, cy0 = 0, cx1 = 0, cy1 = 0;
  if (m0) {
    worldBox(boxA, m0.hitbox, s[L.P1_BASE + L.P_X]!, s[L.P1_BASE + L.P_Y]!, s[L.P1_BASE + L.P_FACING]!);
    worldBox(boxB, hurtbox(s, 1, chars[1]), s[L.P2_BASE + L.P_X]!, s[L.P2_BASE + L.P_Y]!, s[L.P2_BASE + L.P_FACING]!);
    if (overlaps(boxA, boxB)) { hit0 = true; cx0 = idiv(Math.max(boxA.l, boxB.l) + Math.min(boxA.r, boxB.r), 2); cy0 = idiv(Math.max(boxA.b, boxB.b) + Math.min(boxA.t, boxB.t), 2); }
  }
  if (m1) {
    worldBox(boxA, m1.hitbox, s[L.P2_BASE + L.P_X]!, s[L.P2_BASE + L.P_Y]!, s[L.P2_BASE + L.P_FACING]!);
    worldBox(boxB, hurtbox(s, 0, chars[0]), s[L.P1_BASE + L.P_X]!, s[L.P1_BASE + L.P_Y]!, s[L.P1_BASE + L.P_FACING]!);
    if (overlaps(boxA, boxB)) { hit1 = true; cx1 = idiv(Math.max(boxA.l, boxB.l) + Math.min(boxA.r, boxB.r), 2); cy1 = idiv(Math.max(boxA.b, boxB.b) + Math.min(boxA.t, boxB.t), 2); }
  }
  if (hit0 && m0) applyHit(s, 0, m0, ev, cx0, cy0);
  if (hit1 && m1) applyHit(s, 1, m1, ev, cx1, cy1);
}

function resolveThrows(s: Int32Array, chars: Chars, ev: (t: SimEventType, p: number, d: number, x?: number, y?: number) => void): void {
  for (let p = 0; p < 2; p++) {
    const atk = p as 0 | 1, def = (p === 0 ? 1 : 0) as 0 | 1;
    const a = L.pbase(atk), d = L.pbase(def);
    if (s[a + L.P_STATE] !== PState.Throwing) continue;
    const ch = chars[atk];
    const t = s[a + L.P_STATE_T]!;
    if (t < ch.throwStartup || t > ch.throwStartup + 2) continue;
    if (s[d + L.P_STATE] === PState.Thrown) continue;
    const dst = s[d + L.P_STATE]!;
    const grabbable = s[d + L.P_Y]! <= 0 && (isActionableGround(dst) || dst === PState.Attack || dst === PState.Dash || dst === PState.Backdash || dst === PState.Throwing || dst === PState.Blockstun);
    if (!grabbable) continue;
    const dx = s[d + L.P_X]! - s[a + L.P_X]!;
    if (iabs(dx) > C.THROW_RANGE) continue;
    if (isign(dx) !== s[a + L.P_FACING]! && dx !== 0) continue;
    // Grab
    s[d + L.P_STATE] = PState.Thrown; s[d + L.P_STATE_T] = 0; s[d + L.P_MOVE] = -1; s[d + L.P_VX] = 0; s[d + L.P_CROUCH] = 0;
    s[d + L.P_THROW_T] = C.THROW_TECH_WINDOW;
    const thrownFacing = -s[a + L.P_FACING]!;
    if (thrownFacing !== s[d + L.P_FACING]!) mirrorDirHistory(s, d);
    s[d + L.P_FACING] = thrownFacing;
    ev('throw', atk, 0, s[d + L.P_X]!, s[d + L.P_Y]! + fp(80));
    // Both players can't throw each other simultaneously: first index wins.
    return;
  }
}

function updateProjectiles(s: Int32Array, chars: Chars, ev: (t: SimEventType, p: number, d: number, x?: number, y?: number) => void): void {
  // Spawn
  for (let p = 0; p < 2; p++) {
    const b = L.pbase(p as 0 | 1);
    if (s[b + L.P_STATE] !== PState.Attack || s[b + L.P_HIT_DONE]) continue;
    const mi = s[b + L.P_MOVE]!;
    if (mi < 0) continue;
    const m = chars[p]!.moves[mi]!;
    if (!m.projectile || s[b + L.P_STATE_T] !== m.startup + 1) continue;
    for (let i = 0; i < L.MAX_PROJ; i++) {
      const pb = L.PROJ_BASE + i * L.PROJ_SIZE;
      if (s[pb + L.PR_ACTIVE]) continue;
      s[pb + L.PR_ACTIVE] = 1; s[pb + L.PR_OWNER] = p; s[pb + L.PR_MOVE] = mi;
      s[pb + L.PR_X] = s[b + L.P_X]! + imul(s[b + L.P_FACING]!, fp(m.hitbox.x));
      s[pb + L.PR_Y] = fp(m.projectile.y);
      s[pb + L.PR_VX] = imul(s[b + L.P_FACING]!, fp(m.projectile.speed));
      s[pb + L.PR_LIFE] = m.projectile.life;
      s[b + L.P_HIT_DONE] = 1;
      break;
    }
  }
  // Move + collide
  for (let i = 0; i < L.MAX_PROJ; i++) {
    const pb = L.PROJ_BASE + i * L.PROJ_SIZE;
    if (!s[pb + L.PR_ACTIVE]) continue;
    s[pb + L.PR_X] = s[pb + L.PR_X]! + s[pb + L.PR_VX]!;
    s[pb + L.PR_LIFE] = s[pb + L.PR_LIFE]! - 1;
    const owner = s[pb + L.PR_OWNER]! as 0 | 1;
    const def = (owner === 0 ? 1 : 0) as 0 | 1;
    const m = chars[owner].moves[s[pb + L.PR_MOVE]!]!;
    const facing = isign(s[pb + L.PR_VX]!) || 1;
    const rect: Rect = { x: 0, y: 0, w: m.hitbox.w, h: m.hitbox.h };
    worldBox(boxA, rect, s[pb + L.PR_X]!, s[pb + L.PR_Y]!, facing);
    const d = L.pbase(def);
    worldBox(boxB, hurtbox(s, def, chars[def]), s[d + L.P_X]!, s[d + L.P_Y]!, s[d + L.P_FACING]!);
    const x = s[pb + L.PR_X]!;
    if (overlaps(boxA, boxB)) {
      // Temporarily mark the attacker hit-done state so applyHit uses projectile owner facing.
      const a = L.pbase(owner);
      const savedFacing = s[a + L.P_FACING]!, savedDone = s[a + L.P_HIT_DONE]!;
      s[a + L.P_FACING] = facing;
      applyHit(s, owner, m, ev, x, s[pb + L.PR_Y]!);
      s[a + L.P_FACING] = savedFacing; s[a + L.P_HIT_DONE] = savedDone;
      s[pb + L.PR_ACTIVE] = 0;
    } else if (s[pb + L.PR_LIFE]! <= 0 || x < -fp(100) || x > C.STAGE_WIDTH + fp(100)) {
      s[pb + L.PR_ACTIVE] = 0;
    }
  }
}

// ---------------------------------------------------------------- rounds

function checkRoundEnd(s: Int32Array, ev: (t: SimEventType, p: number, d: number, x?: number, y?: number) => void): void {
  const hp0 = s[L.P1_BASE + L.P_HP]!, hp1 = s[L.P2_BASE + L.P_HP]!;
  let winner = -1;
  if (hp0 <= 0 && hp1 <= 0) winner = 2;
  else if (hp0 <= 0) winner = 1;
  else if (hp1 <= 0) winner = 0;
  else if (s[L.S_TIMER]! <= 0) winner = hp0 > hp1 ? 0 : hp1 > hp0 ? 1 : 2;
  if (winner < 0) return;
  s[L.S_WINNER] = winner;
  s[L.S_PHASE] = Phase.RoundEnd; s[L.S_PHASE_T] = 0;
  s[L.S_HITSTOP] = 0;
  s[L.S_KO_SLOWMO] = hp0 <= 0 || hp1 <= 0 ? 1 : 0;
  for (let p = 0; p < 2; p++) {
    const b = L.pbase(p as 0 | 1);
    const lost = winner === 2 || winner !== p;
    if (s[b + L.P_HP]! <= 0) {
      s[b + L.P_STATE] = PState.KO; s[b + L.P_STATE_T] = 0; s[b + L.P_MOVE] = -1;
      if (s[b + L.P_Y]! <= 0) { s[b + L.P_VY] = fp(8); s[b + L.P_Y] = 1; }
      s[b + L.P_VX] = imul(-s[b + L.P_FACING]!, fp(6));
      ev('ko', p, 0, s[b + L.P_X]!, s[b + L.P_Y]! + fp(80));
    } else if (!lost) {
      if (isActionableGround(s[b + L.P_STATE]!)) { s[b + L.P_STATE] = PState.Win; s[b + L.P_STATE_T] = 0; s[b + L.P_VX] = 0; }
    }
  }
  if (winner === 0 || winner === 2) s[L.S_P1_WINS] = s[L.S_P1_WINS]! + 1;
  if (winner === 1 || winner === 2) s[L.S_P2_WINS] = s[L.S_P2_WINS]! + 1;
  ev('round_end', -1, winner);
}

function advanceRound(s: Int32Array, ev: (t: SimEventType, p: number, d: number, x?: number, y?: number) => void): void {
  const w0 = s[L.S_P1_WINS]! >= C.ROUNDS_TO_WIN, w1 = s[L.S_P2_WINS]! >= C.ROUNDS_TO_WIN;
  if (w0 && w1) {
    // Both reached the target simultaneously: sudden death round at reduced HP.
    s[L.S_SUDDEN] = 1;
    s[L.S_P1_WINS] = C.ROUNDS_TO_WIN - 1; s[L.S_P2_WINS] = C.ROUNDS_TO_WIN - 1;
  } else if (w0 || w1) {
    s[L.S_MATCH_WINNER] = w0 ? 0 : 1;
    s[L.S_PHASE] = Phase.MatchEnd; s[L.S_PHASE_T] = 0;
    ev('match_end', -1, s[L.S_MATCH_WINNER]!);
    return;
  }
  s[L.S_ROUND] = s[L.S_ROUND]! + 1;
  resetRound(s);
}

/** Advance RNG and return a value; exposed for stage/VFX seeds that must stay in lockstep. */
export function nextRandom(s: Int32Array): number {
  const r = xorshift32(s[L.S_RNG]!);
  s[L.S_RNG] = r;
  return r >>> 0;
}
