import {
  FP_ONE,
  MAX_HP,
  IN_DOWN,
  IN_LEFT,
  IN_LP,
  IN_LK,
  IN_RIGHT,
  IN_RK,
  IN_RP,
  IN_UP,
  MAX_PROJ,
  P1_BASE,
  P2_BASE,
  PR_ACTIVE,
  PR_OWNER,
  PR_VX,
  PR_X,
  PROJ_BASE,
  PROJ_SIZE,
  P_HP,
  P_FACING,
  P_STATE,
  P_STATE_T,
  P_X,
  P_Y,
  Phase,
  PState,
  S_PHASE,
  xorshift32,
  P_MOVE,
  type Character,
  type HitLevel,
  type Move,
} from '@gamep2p/sim';

/**
 * Distances (px) that bound the CPU's decisions. Normals reach roughly 80-110 px, so
 * ATTACK_RANGE is where a poke can connect and APPROACH_RANGE is where walking in is safe-ish.
 */
export const ATTACK_RANGE = 105;
export const THROW_RANGE = 62;
export const APPROACH_RANGE = 240;
/** A jumping opponent inside this range is close enough that an anti-air will catch them. */
export const ANTI_AIR_RANGE = 130;
/** How close the CPU has to be, while airborne, before its jump-in attack is worth pressing. */
export const AIR_ATTACK_RANGE = 115;
/**
 * How close an incoming projectile has to be before the CPU blocks it (px).
 *
 * Every shipped projectile is a `mid`, so standing block (back, no down) covers all of them; the
 * range is wide enough that the block is already up before the fastest one (13 px/frame) arrives
 * even at the CPU's slowest reaction time.
 */
export const PROJ_BLOCK_RANGE = 200;
/** Frames the CPU keeps holding back after spotting a projectile, so the block does not drop early. */
export const PROJ_BLOCK_FRAMES = 12;
/** Frames between decisions: the CPU cannot react faster than a human's ~10 frame reaction. */
export const REACT_FRAMES = 10;

/** Versus-CPU difficulty. `normal` is the tuning the training dummy has always used. */
export type CpuDifficulty = 'easy' | 'normal' | 'hard';
export const CPU_DIFFICULTIES: CpuDifficulty[] = ['easy', 'normal', 'hard'];

export interface CpuTuning {
  /** Frames a decision is held; the effective reaction time. */
  react: number;
  /** Percent chance an incoming attack is actually blocked (the rest of the time the CPU keeps doing what it was doing). */
  block: number;
  /** Frames between attacks. */
  cooldown: number;
  /** Percent chance a throw is taken at throw range. */
  throwChance: number;
  /** Percent chance an attack decision becomes a motion special instead of a normal. */
  special: number;
  /** Percent chance the desperation super is fired once it is armed and in range. */
  super: number;
}

export const CPU_TUNING: Record<CpuDifficulty, CpuTuning> = {
  // Slow to react, blocks less than half of what it sees, and pokes rarely.
  easy: { react: 20, block: 40, cooldown: 36, throwChance: 10, special: 10, super: 25 },
  normal: { react: REACT_FRAMES, block: 100, cooldown: 18, throwChance: 25, special: 30, super: 60 },
  // Near frame-perfect blocking and much tighter pressure.
  hard: { react: 6, block: 100, cooldown: 11, throwChance: 35, special: 50, super: 90 },
};
/** Frames a chosen attack button is held; long enough that press latching is irrelevant. */
export const PRESS_FRAMES = 3;

const ATTACKS = [IN_LP, IN_RP, IN_LK, IN_RK] as const;

/** Button mask for a move's `cmd` string. */
const CMD_MASK: Record<Move['cmd'], number> = {
  LP: IN_LP, RP: IN_RP, LK: IN_LK, RK: IN_RK,
  'LP+RP': IN_LP | IN_RP,
  'LK+RK': IN_LK | IN_RK,
};

/**
 * Frames each direction of a motion is held.
 *
 * The sim keeps a 24 frame direction history and only needs the directions to appear *in order*,
 * so one frame each would be enough - but holding two keeps the whole quarter-circle comfortably
 * inside the window (3 directions = 6 frames) and reads as a deliberate motion in the training
 * input display rather than as a one-frame glitch.
 */
export const MOTION_HOLD = 2;

/** A special the CPU can perform: the motion to walk through and the buttons to end it with. */
export interface CpuSpecial {
  motion: Move['motion'];
  mask: number;
}

/** True for a ground move that launches, i.e. the character's anti-air. */
function launches(m: Move): boolean {
  return m.ground && !m.air && m.launch > 0 && m.requiresHpBelowPct === undefined;
}

/**
 * Absolute direction bits for one relative motion direction.
 *
 * The sim converts absolute left/right into forward/back using the player's facing (`relDir`), so
 * the CPU has to convert back the same way or its quarter-circles come out mirrored whenever it is
 * standing on the left of the screen.
 */
export function dirMask(dir: Move['motion'][number], facing: number): number {
  const fwd = facing === 1 ? IN_RIGHT : IN_LEFT;
  const back = facing === 1 ? IN_LEFT : IN_RIGHT;
  switch (dir) {
    case 'forward': return fwd;
    case 'back': return back;
    case 'down': return IN_DOWN;
    case 'downforward': return IN_DOWN | fwd;
    case 'downback': return IN_DOWN | back;
    case 'up': return IN_UP;
    default: return 0;
  }
}

/** Free to act: not attacking, in stun, down, getting up, throwing/thrown or KO'd. */
function canAct(s: Int32Array, base: number): boolean {
  const st = s[base + P_STATE]!;
  return st <= 3 || st === PState.Dash || st === PState.Backdash;
}

/**
 * True when a projectile the CPU does not own is active, travelling toward it and close enough to
 * matter. Until this existed the CPU walked straight into every fireball: `threatening` only looks
 * at the opponent's state, and a projectile outlives the move that spawned it.
 */
export function projectileIncoming(s: Int32Array, base: number, me: 0 | 1): boolean {
  const x = s[base + P_X]!;
  for (let i = 0; i < MAX_PROJ; i++) {
    const b = PROJ_BASE + i * PROJ_SIZE;
    if (!s[b + PR_ACTIVE] || s[b + PR_OWNER] === me) continue;
    const dx = x - s[b + PR_X]!;
    // Approaching: the projectile's velocity points at the CPU.
    if (Math.sign(dx) !== Math.sign(s[b + PR_VX]!)) continue;
    if (Math.abs(dx) / FP_ONE <= PROJ_BLOCK_RANGE) return true;
  }
  return false;
}

/**
 * The hit level of the attack the opponent is currently committed to, or null when it is not
 * attacking or its character is unknown.
 *
 * The sim stores the move index the attack started with in `P_MOVE`, so the level is readable from
 * the snapshot alone - which is what lets the CPU crouch-block exactly the lows and stand
 * everything else instead of guessing.
 */
export function incomingLevel(s: Int32Array, foe: number, foeChar?: Character): HitLevel | null {
  if (!foeChar || s[foe + P_STATE] !== PState.Attack) return null;
  const mi = s[foe + P_MOVE]!;
  if (mi < 0) return null;
  return foeChar.moves[mi]?.level ?? null;
}

/** True while the human is in the startup/active part of an attack, i.e. worth blocking. */
function threatening(s: Int32Array, base: number): boolean {
  const st = s[base + P_STATE]!;
  return st === PState.Attack && s[base + P_STATE_T]! < 24;
}

/**
 * Deterministic CPU opponent for the training dummy (and, later, a versus-CPU mode).
 *
 * It reads only the sim snapshot and its own xorshift state, never the sim's RNG, so it cannot
 * perturb determinism; it returns an input bitmask exactly like a keyboard would, so everything
 * downstream (rollback, replay, frame advantage) treats it as an ordinary player.
 *
 * The behaviour is deliberately readable rather than strong: block what is coming, walk into
 * range, poke or throw when close, and back off after a whiff.
 */
export class Cpu {
  private rng: number;
  /** Frames left holding the current decision. */
  private hold = 0;
  private held = 0;
  /** Frames left before another attack may be started (so it does not mash). */
  private cooldown = 0;

  /**
   * Scripted inputs, one mask per frame, played back before any new decision. A motion special is
   * the only multi-frame command in the game, so this is the CPU's equivalent of a player rolling a
   * quarter-circle: once started it is committed, and being interrupted drops it.
   */
  private queue: number[] = [];

  private readonly t: CpuTuning;
  /** Ground motion specials of the character the CPU is playing; empty when it was given none. */
  private readonly specials: CpuSpecial[] = [];
  /** The desperation super (a button pair, no motion) and the HP percentage that arms it. */
  private readonly superMove: { mask: number; pct: number } | null = null;
  /**
   * The move used against a jumping opponent: the character's launching special (a dragon punch)
   * when it has one, otherwise its launching normal. Both exist on every shipped character.
   */
  private readonly antiAir: CpuSpecial | null = null;
  /** Air normals, pressed during the CPU's own jump-ins; empty when it was given no character. */
  private readonly airMoves: number[] = [];
  /**
   * The opponent's parsed character, used only to read the hit level of the move it is currently
   * performing. Without it the CPU guesses its block height, exactly as it always did.
   */
  private readonly foeChar: Character | undefined;

  /**
   * `char` is the CPU-controlled fighter's parsed character. Without it the CPU still plays, it
   * just never reaches for a special or a super - which is exactly how it behaved before, and all
   * the training dummy needs.
   */
  constructor(seed = 0x9e3779b9, difficulty: CpuDifficulty = 'normal', char?: Character, foeChar?: Character) {
    this.foeChar = foeChar;
    this.rng = seed | 0;
    this.t = CPU_TUNING[difficulty];
    let aaNormal: CpuSpecial | null = null;
    for (const m of char?.moves ?? []) {
      if (m.air) {
        this.airMoves.push(CMD_MASK[m.cmd]);
        continue;
      }
      if (!m.ground) continue;
      if (launches(m)) {
        const cand: CpuSpecial = { motion: m.motion, mask: CMD_MASK[m.cmd] };
        // A launching special outranks a launching normal: it is the character's real reversal.
        if (m.motion.length > 0) this.antiAir ??= cand;
        else aaNormal ??= cand;
      }
      if (m.requiresHpBelowPct !== undefined) {
        if (this.superMove === null && m.motion.length === 0) this.superMove = { mask: CMD_MASK[m.cmd], pct: m.requiresHpBelowPct };
        continue;
      }
      if (m.motion.length > 0) this.specials.push({ motion: m.motion, mask: CMD_MASK[m.cmd] });
    }
    this.antiAir ??= aaNormal;
  }

  reset(): void {
    this.hold = 0;
    this.held = 0;
    this.cooldown = 0;
    this.queue.length = 0;
  }

  /** Returns 0..99. */
  private roll(): number {
    this.rng = xorshift32(this.rng);
    return (this.rng >>> 8) % 100;
  }

  /** One frame of input for the CPU-controlled player (`me`, 0 or 1). */
  step(s: Int32Array, me: 0 | 1 = 1): number {
    const base = me === 0 ? P1_BASE : P2_BASE;
    const foe = me === 0 ? P2_BASE : P1_BASE;
    if (s[S_PHASE] !== Phase.Fight || s[base + P_HP]! <= 0) {
      this.reset();
      return 0;
    }
    if (this.cooldown > 0) this.cooldown--;
    if (!canAct(s, base)) {
      // Mid-move or in stun: keep holding away so the CPU blocks the rest of a string on wake-up.
      // A motion in progress is abandoned - the sim clears the direction history on any move
      // anyway, so finishing it would only press a button out of nowhere.
      this.hold = 0;
      this.queue.length = 0;
      if (!threatening(s, foe) && !projectileIncoming(s, base, me)) return 0;
      const away = this.away(s, base, foe);
      // Same height rule as the actionable block: a low started while the CPU is still in blockstun
      // has to be met crouching or it lands.
      return incomingLevel(s, foe, this.foeChar) === 'low' ? away | IN_DOWN : away;
    }
    // A committed motion outranks a new decision: the special only comes out if the whole
    // quarter-circle reaches the sim inside its 24 frame window.
    if (this.queue.length > 0) return this.queue.shift()!;
    if (this.hold > 0) {
      this.hold--;
      return this.held;
    }
    // -1 lets decide() opt out of the default reaction time: a blocked string is held longer than
    // one reaction, and an attack press is held only as long as the button needs to be down. Before
    // this the assignment below overwrote both, so every decision lasted exactly `react` frames.
    this.hold = -1;
    this.held = this.decide(s, base, foe, me);
    if (this.hold < 0) this.hold = this.t.react - 1;
    return this.held;
  }

  /**
   * Queue a motion special and return its first frame: each direction held for MOTION_HOLD frames,
   * then the button pressed on its own so the press is fresh (the sim needs a rising edge) with the
   * motion still inside its history window.
   */
  private startSpecial(sp: CpuSpecial, facing: number): number {
    this.hold = 0;
    this.queue.length = 0;
    for (const d of sp.motion) for (let i = 0; i < MOTION_HOLD; i++) this.queue.push(dirMask(d, facing));
    for (let i = 0; i < PRESS_FRAMES; i++) this.queue.push(sp.mask);
    return this.queue.shift()!;
  }

  /** The direction bit that walks/blocks away from the opponent. */
  private away(s: Int32Array, base: number, foe: number): number {
    return s[foe + P_X]! > s[base + P_X]! ? IN_LEFT : IN_RIGHT;
  }

  private toward(s: Int32Array, base: number, foe: number): number {
    return s[foe + P_X]! > s[base + P_X]! ? IN_RIGHT : IN_LEFT;
  }

  private decide(s: Int32Array, base: number, foe: number, me: 0 | 1): number {
    const dist = Math.abs(s[foe + P_X]! - s[base + P_X]!) / FP_ONE;
    const toward = this.toward(s, base, foe);
    const away = this.away(s, base, foe);

    // The CPU can act during its own jump (PState.Jump is actionable) but every ground button is
    // rejected by the sim's air/ground move filter, so without this a jump-in was always empty.
    if (s[base + P_Y]! > 0) {
      if (this.airMoves.length > 0 && dist <= AIR_ATTACK_RANGE) {
        this.hold = PRESS_FRAMES;
        return this.airMoves[this.roll() % this.airMoves.length]!;
      }
      this.hold = 2;
      return dist > AIR_ATTACK_RANGE ? toward : 0;
    }

    const foeAir = s[foe + P_Y]! > 0;
    // Anti-air: a jumping opponent is the one situation a launcher is for, and it is also the one
    // situation where blocking low or reaching for a throw does nothing at all.
    if (foeAir && this.antiAir && this.cooldown === 0 && dist <= ANTI_AIR_RANGE) {
      this.cooldown = this.t.cooldown;
      if (this.antiAir.motion.length > 0) return this.startSpecial(this.antiAir, s[base + P_FACING]!);
      this.hold = PRESS_FRAMES;
      return this.antiAir.mask;
    }

    // A fireball on screen outranks everything else: it cannot be thrown, poked or anti-aired, and
    // walking forward into it is the one decision that is always wrong. Blocked standing because
    // every projectile in the game is a `mid`.
    if (projectileIncoming(s, base, me)) {
      this.hold = PROJ_BLOCK_FRAMES;
      return away;
    }

    // Defence first: an incoming attack in range is blocked, sometimes crouch-blocked.
    if (threatening(s, foe) && dist < ATTACK_RANGE + 40 && (this.t.block >= 100 || this.roll() < this.t.block)) {
      this.hold = 6;
      // Block at the height the incoming move actually demands: lows are only blocked crouching,
      // mids only standing. Guess (the old behaviour) when the opponent's character is unknown.
      const lvl = incomingLevel(s, foe, this.foeChar);
      if (lvl !== null) return lvl === 'low' ? away | IN_DOWN : away;
      return this.roll() < 35 ? away | IN_DOWN : away;
    }

    // Desperation super: the HUD already tells the human when theirs is armed, and until now the
    // CPU never used its own, so the mechanic simply did not exist on the other side of the screen.
    const sup = this.superMove;
    if (sup && this.cooldown === 0 && dist <= ATTACK_RANGE && s[base + P_HP]! * 100 <= MAX_HP * sup.pct && this.roll() < this.t.super) {
      this.cooldown = 90;
      this.hold = PRESS_FRAMES;
      return sup.mask; // no direction: the super's `dir` is neutral
    }

    // Motion special: scripted over the next few frames instead of returned as one mask.
    if (this.specials.length > 0 && this.cooldown === 0 && dist <= APPROACH_RANGE && this.roll() < this.t.special) {
      const sp = this.specials[this.roll() % this.specials.length]!;
      this.cooldown = 48;
      return this.startSpecial(sp, s[base + P_FACING]!);
    }

    if (dist <= THROW_RANGE && !foeAir && this.cooldown === 0 && this.roll() < this.t.throwChance) {
      this.cooldown = 40;
      this.hold = PRESS_FRAMES;
      return IN_LP | IN_RP;
    }

    if (dist <= ATTACK_RANGE) {
      if (this.cooldown > 0) return this.roll() < 50 ? away : 0;
      const r = this.roll();
      this.cooldown = this.t.cooldown;
      this.hold = PRESS_FRAMES;
      const btn = ATTACKS[r % ATTACKS.length]!;
      // Low pokes come out crouching, so the mix is not all standing highs.
      return r < 30 ? btn | IN_DOWN : btn;
    }

    if (dist <= APPROACH_RANGE) {
      const r = this.roll();
      if (r < 12) return toward | IN_UP; // jump-in
      if (r < 22) return away; // brief spacing reset
      return toward;
    }

    return this.roll() < 85 ? toward : 0;
  }
}
