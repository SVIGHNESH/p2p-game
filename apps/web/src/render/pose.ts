/**
 * Procedural fighter poses. Pure: a state snapshot in, joint positions out, so the renderer stays a function of
 * the sim state (rollbacks and replays draw the same figure) and the maths is unit-testable without Pixi.
 *
 * Coordinates are local to the fighter: x grows toward the facing direction (the renderer mirrors with scale.x),
 * y grows downward with 0 at the feet, so a standing head sits at a negative y.
 */
import { P_CROUCH, P_HITSTUN, P_BLOCKSTUN, P_KNOCKDOWN, P_MOVE, P_STATE, P_STATE_T, P_VY, P_Y, pbase, type Character, type Move } from '@gamep2p/sim';

export interface Pt { x: number; y: number }

export interface Pose {
  head: Pt;
  neck: Pt;
  hip: Pt;
  /** Front (facing side) and back limbs. */
  handF: Pt;
  handB: Pt;
  footF: Pt;
  footB: Pt;
  /** Elbow / knee bend direction hints, -1..1, used to pick which side the joint bulges to. */
  elbowF: number;
  elbowB: number;
  kneeF: number;
  kneeB: number;
  /** Torso lean in px at the shoulders (positive = forward). */
  lean: number;
  /** True when the figure is lying on the floor. */
  down: boolean;
}

/** Body proportions per archetype: the same skeleton reads as a different build. */
export interface Build {
  /** Stroke width for limbs and torso. */
  limb: number;
  torso: number;
  headR: number;
  /** Shoulder half-width. */
  shoulder: number;
}

export function buildFor(ch: Character): Build {
  switch (ch.archetype) {
    case 'grappler':
      return { limb: 16, torso: 34, headR: 15, shoulder: 26 };
    case 'zoner':
      return { limb: 9, torso: 18, headR: 13, shoulder: 16 };
    case 'rushdown':
    default:
      return { limb: 12, torso: 24, headR: 14, shoulder: 20 };
  }
}

const enum St { Idle = 0, Walk, Crouch, Jump, Attack, Hitstun, Blockstun, Knockdown, Getup, Dash, Backdash, Throwing, Thrown, KO, Win }

function isKick(m: Move): boolean {
  return m.cmd === 'LK' || m.cmd === 'RK' || m.cmd === 'LK+RK';
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpPt(a: Pt, b: Pt, t: number): Pt {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) };
}

/**
 * Blend two poses. Used both to shape a single frame's pose and, by the renderer, to draw the
 * figure between two sim frames so the limbs glide at display rate instead of stepping at 60 Hz.
 */
export function mixPose(a: Pose, b: Pose, t: number): Pose {
  return {
    head: lerpPt(a.head, b.head, t),
    neck: lerpPt(a.neck, b.neck, t),
    hip: lerpPt(a.hip, b.hip, t),
    handF: lerpPt(a.handF, b.handF, t),
    handB: lerpPt(a.handB, b.handB, t),
    footF: lerpPt(a.footF, b.footF, t),
    footB: lerpPt(a.footB, b.footB, t),
    elbowF: lerp(a.elbowF, b.elbowF, t),
    elbowB: lerp(a.elbowB, b.elbowB, t),
    kneeF: lerp(a.kneeF, b.kneeF, t),
    kneeB: lerp(a.kneeB, b.kneeB, t),
    lean: lerp(a.lean, b.lean, t),
    down: t < 0.5 ? a.down : b.down,
  };
}

/** Standing guard: the base every other pose is built from. `h` is the standing height. */
function stance(h: number, bob: number): Pose {
  const hipY = -h * 0.5 + bob;
  const neckY = -h + 30 + bob;
  return {
    head: { x: 2, y: -h + 14 + bob },
    neck: { x: 0, y: neckY },
    hip: { x: 0, y: hipY },
    handF: { x: 22, y: neckY + 16 },
    handB: { x: 10, y: neckY + 26 },
    footF: { x: 16, y: 0 },
    footB: { x: -16, y: 0 },
    elbowF: -1,
    elbowB: -1,
    kneeF: 1,
    kneeB: -1,
    lean: 0,
    down: false,
  };
}

function lying(h: number): Pose {
  const len = h * 0.42;
  return {
    head: { x: -len - 14, y: -14 },
    neck: { x: -len, y: -14 },
    hip: { x: 0, y: -12 },
    handF: { x: -len + 10, y: -4 },
    handB: { x: -len - 4, y: -24 },
    footF: { x: len * 0.8, y: -6 },
    footB: { x: len * 0.7, y: -14 },
    elbowF: 1,
    elbowB: -1,
    kneeF: 1,
    kneeB: 1,
    lean: 0,
    down: true,
  };
}

export interface PoseInput {
  state: number;
  stateT: number;
  /** Height above the floor in px (0 = grounded). */
  airY: number;
  vy: number;
  crouch: boolean;
  knockdown: boolean;
  hitstun: boolean;
  blockstun: boolean;
  /** Current move (any phase), or null. */
  move: Move | null;
}

/** Read the pose inputs for a player straight out of a state snapshot. */
export function poseInputFromState(s: Int32Array, p: 0 | 1, ch: Character): PoseInput {
  const b = pbase(p);
  const mi = s[b + P_MOVE]!;
  const st = s[b + P_STATE]!;
  return {
    state: st,
    stateT: s[b + P_STATE_T]!,
    airY: s[b + P_Y]! / 64,
    vy: s[b + P_VY]! / 64,
    crouch: s[b + P_CROUCH]! === 1 || st === St.Crouch,
    knockdown: s[b + P_KNOCKDOWN]! === 1 || st === St.Knockdown || st === St.KO,
    hitstun: s[b + P_HITSTUN]! > 0 || st === St.Hitstun || st === St.Thrown,
    blockstun: s[b + P_BLOCKSTUN]! > 0 || st === St.Blockstun,
    move: st === St.Attack && mi >= 0 ? ch.moves[mi] ?? null : null,
  };
}

/** Compute the figure for one fighter. Deterministic in its inputs; no clocks. */
export function poseFor(inp: PoseInput, ch: Character): Pose {
  const h = ch.standHurtbox.h;
  const t = inp.stateT;
  const st = inp.state;

  if (inp.knockdown && st !== St.Getup) {
    if (st === St.Knockdown || st === St.KO) {
      // Fall: tilt from a hit pose into the lying pose over the first frames.
      const k = Math.min(1, t / 8);
      const fall = mixPose(hit(h, 1), lying(h), k);
      return fall;
    }
    return lying(h);
  }

  switch (st) {
    case St.Getup: {
      const k = Math.min(1, t / 14);
      return mixPose(lying(h), stance(h, 0), k);
    }
    case St.KO:
    case St.Knockdown:
      return lying(h);
    case St.Hitstun:
    case St.Thrown: {
      const k = Math.min(1, t / 3);
      const pose = hit(h, k);
      if (st === St.Thrown) {
        pose.footF.y = -30;
        pose.footB.y = -20;
        pose.handF.y -= 20;
        pose.handB.y -= 30;
      }
      return pose;
    }
    case St.Blockstun:
      return guard(h, inp.crouch);
    case St.Attack:
      if (inp.move) return attack(h, inp.move, t, inp.crouch, inp.airY > 0);
      break;
    case St.Throwing: {
      const p = stance(h, 0);
      p.lean = 10;
      p.handF = { x: 46, y: p.neck.y + 10 };
      p.handB = { x: 40, y: p.neck.y + 24 };
      p.elbowF = 1;
      p.elbowB = 1;
      p.footF.x = 26;
      return p;
    }
    case St.Dash: {
      const p = stance(h, 4);
      p.lean = 14;
      p.footF.x = 34;
      p.footB.x = -30;
      p.handF = { x: 6, y: p.neck.y + 30 };
      p.handB = { x: -22, y: p.neck.y + 20 };
      p.elbowB = 1;
      return p;
    }
    case St.Backdash: {
      const p = stance(h, 4);
      p.lean = -12;
      p.footF.x = 30;
      p.footB.x = -34;
      p.handF = { x: 28, y: p.neck.y + 6 };
      p.handB = { x: 4, y: p.neck.y + 30 };
      return p;
    }
    case St.Win: {
      const p = stance(h, 0);
      const k = Math.min(1, t / 10);
      p.handF = { x: 18, y: lerp(p.neck.y + 16, -h - 24, k) };
      p.handB = { x: -12, y: p.neck.y + 20 };
      p.elbowF = 1;
      p.head.y -= 2 * k;
      return p;
    }
    default:
      break;
  }

  if (inp.airY > 0 || st === St.Jump) return jump(h, inp.vy, inp.crouch);
  if (inp.blockstun) return guard(h, inp.crouch);
  if (inp.crouch) return crouch(h, t);
  if (st === St.Walk) return walk(h, t);
  return idle(h, t);
}

function idle(h: number, t: number): Pose {
  // Slow breathing bob; the head drifts a touch later than the shoulders.
  const bob = Math.sin(t / 18) * 2;
  const p = stance(h, bob);
  p.head.y += Math.sin(t / 18 - 0.6) * 1;
  p.handF.y += Math.sin(t / 14) * 1.5;
  return p;
}

function walk(h: number, t: number): Pose {
  const ph = t * 0.32;
  const s = Math.sin(ph);
  const p = stance(h, Math.abs(Math.cos(ph)) * 2);
  p.footF = { x: 16 + 18 * s, y: -Math.max(0, Math.sin(ph)) * 10 };
  p.footB = { x: -16 - 18 * s, y: -Math.max(0, -Math.sin(ph)) * 10 };
  p.kneeF = 1;
  p.kneeB = 1;
  p.handF.x += -4 * s;
  p.handB.x += 4 * s;
  p.lean = 3;
  return p;
}

function crouch(h: number, t: number): Pose {
  const bob = Math.sin(t / 18) * 1;
  const hipY = -h * 0.28 + bob;
  const neckY = -h * 0.62 + bob;
  return {
    head: { x: 6, y: neckY - 16 },
    neck: { x: 4, y: neckY },
    hip: { x: -4, y: hipY },
    handF: { x: 24, y: neckY + 18 },
    handB: { x: 10, y: neckY + 28 },
    footF: { x: 26, y: 0 },
    footB: { x: -22, y: 0 },
    elbowF: -1,
    elbowB: -1,
    kneeF: 1,
    kneeB: -1,
    lean: 6,
    down: false,
  };
}

function guard(h: number, crouching: boolean): Pose {
  const p = crouching ? crouch(h, 0) : stance(h, 0);
  const ny = p.neck.y;
  p.handF = { x: 20, y: ny + 12 };
  p.handB = { x: 18, y: ny + 34 };
  p.elbowF = -1;
  p.elbowB = -1;
  p.lean = -4;
  p.head.x -= 4;
  return p;
}

function hit(h: number, k: number): Pose {
  const p = stance(h, 0);
  p.lean = -14 * k;
  p.head.x -= 14 * k;
  p.head.y += 4 * k;
  p.handF = { x: 8 - 30 * k, y: p.neck.y + 12 - 10 * k };
  p.handB = { x: -6 - 24 * k, y: p.neck.y + 30 };
  p.elbowF = 1;
  p.elbowB = 1;
  p.footF.x = 22;
  p.footB.x = -8;
  p.kneeB = 1;
  return p;
}

function jump(h: number, vy: number, tuck: boolean): Pose {
  const p = stance(h, 0);
  const rising = vy > 0;
  const tuckK = tuck || rising ? 1 : 0.35;
  p.footF = { x: 18, y: -26 * tuckK };
  p.footB = { x: -10, y: -34 * tuckK };
  p.kneeF = 1;
  p.kneeB = 1;
  p.handF = { x: 16, y: p.neck.y + 4 };
  p.handB = { x: -18, y: p.neck.y + 8 - (rising ? 14 : 0) };
  p.elbowB = 1;
  p.lean = rising ? 4 : -2;
  return p;
}

function attack(h: number, m: Move, t: number, crouching: boolean, airborne: boolean): Pose {
  const base = airborne ? jump(h, -1, false) : crouching ? crouch(h, 0) : stance(h, 0);
  // Attack targets the hitbox centre; before the active window the limb winds back, after it, returns.
  const tx = m.hitbox.x + m.hitbox.w / 2;
  const ty = -(m.hitbox.y + m.hitbox.h / 2);
  const startup = Math.max(1, m.startup);
  let k: number;
  if (t <= startup) k = -0.35 * (t / startup); // wind-up: pull back
  else if (t <= startup + m.active) k = 1;
  else {
    const rec = Math.max(1, m.recovery);
    k = 1 - Math.min(1, (t - startup - m.active) / rec);
  }
  const p = { ...base, head: { ...base.head }, handF: { ...base.handF }, handB: { ...base.handB }, footF: { ...base.footF }, footB: { ...base.footB } };
  const kick = isKick(m);
  const target: Pt = { x: tx, y: ty };
  const lunge = Math.max(0, k);
  if (kick) {
    const restF = base.footF;
    p.footF = k < 0 ? { x: restF.x - 10, y: restF.y - 8 } : lerpPt(restF, target, lunge);
    p.kneeF = ty < -h * 0.4 ? -1 : 1;
    p.handF = { x: base.handF.x - 10 * lunge, y: base.handF.y };
    p.handB = { x: base.handB.x - 16 * lunge, y: base.handB.y - 4 };
    p.lean = -6 * lunge;
    if (!airborne && !crouching) p.hip = { x: base.hip.x - 4 * lunge, y: base.hip.y };
  } else {
    const restF = base.handF;
    p.handF = k < 0 ? { x: restF.x - 14, y: restF.y + 6 } : lerpPt(restF, target, lunge);
    p.elbowF = ty < base.neck.y ? 1 : -1;
    p.handB = { x: base.handB.x - 12 * lunge, y: base.handB.y + 4 * lunge };
    p.lean = m.projectile ? 6 * lunge : 12 * lunge;
    p.head.x += 4 * lunge;
    if (!airborne && !crouching) {
      p.footF = { x: base.footF.x + 10 * lunge, y: 0 };
      p.kneeF = 1;
    }
  }
  if (m.launch > 0 && !kick && k > 0) {
    // Uppercut: launcher punches travel up, so the back foot leaves the floor a touch.
    p.footB = { x: base.footB.x, y: -8 * lunge };
  }
  return p;
}
