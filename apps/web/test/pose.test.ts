import { describe, expect, it } from 'vitest';
import { createState, parseCharacter, P_STATE, P_STATE_T, P_MOVE, P_Y, P_VY, pbase, type Character } from '@gamep2p/sim';
import kael from '../../../packages/sim/characters/kael.json';
import brak from '../../../packages/sim/characters/brak.json';
import sable from '../../../packages/sim/characters/sable.json';
import { buildFor, mixPose, poseFor, poseInputFromState, type PoseInput } from '../src/render/pose.js';

const KAEL: Character = parseCharacter(kael);
const BRAK: Character = parseCharacter(brak);
const SABLE: Character = parseCharacter(sable);

const enum St { Idle = 0, Walk, Crouch, Jump, Attack, Hitstun, Blockstun, Knockdown, Getup, Dash, Backdash, Throwing, Thrown, KO, Win }

function inp(over: Partial<PoseInput>): PoseInput {
  return { state: St.Idle, stateT: 0, airY: 0, vy: 0, crouch: false, knockdown: false, hitstun: false, blockstun: false, move: null, ...over };
}

describe('pose', () => {
  it('idle keeps both feet on the floor and the head near the standing height', () => {
    const p = poseFor(inp({ stateT: 7 }), KAEL);
    expect(p.footF.y).toBe(0);
    expect(p.footB.y).toBe(0);
    expect(p.head.y).toBeLessThan(-KAEL.standHurtbox.h + 30);
    expect(p.down).toBe(false);
  });

  it('is deterministic in its inputs', () => {
    const a = poseFor(inp({ state: St.Walk, stateT: 13 }), BRAK);
    const b = poseFor(inp({ state: St.Walk, stateT: 13 }), BRAK);
    expect(a).toEqual(b);
  });

  it('crouching lowers the head below the standing head', () => {
    const stand = poseFor(inp({}), KAEL);
    const crouch = poseFor(inp({ state: St.Crouch, crouch: true }), KAEL);
    expect(crouch.head.y).toBeGreaterThan(stand.head.y);
    expect(crouch.head.y).toBeLessThan(-KAEL.crouchHurtbox.h * 0.5);
  });

  it('a punch reaches the hitbox centre during active frames and winds back during startup', () => {
    const jab = KAEL.moves.find((m) => m.name === 'jab')!;
    const rest = poseFor(inp({}), KAEL).handF;
    const wind = poseFor(inp({ state: St.Attack, stateT: jab.startup, move: jab }), KAEL);
    expect(wind.handF.x).toBeLessThan(rest.x);
    const active = poseFor(inp({ state: St.Attack, stateT: jab.startup + 1, move: jab }), KAEL);
    expect(active.handF.x).toBeCloseTo(jab.hitbox.x + jab.hitbox.w / 2);
    expect(active.handF.y).toBeCloseTo(-(jab.hitbox.y + jab.hitbox.h / 2));
    const done = poseFor(inp({ state: St.Attack, stateT: jab.startup + jab.active + jab.recovery, move: jab }), KAEL);
    expect(done.handF.x).toBeCloseTo(rest.x);
  });

  it('a kick moves the front foot, not the hand', () => {
    const kick = KAEL.moves.find((m) => m.cmd === 'LK' && m.motion.length === 0 && !m.air)!;
    const rest = poseFor(inp({}), KAEL);
    const p = poseFor(inp({ state: St.Attack, stateT: kick.startup + 1, move: kick }), KAEL);
    expect(p.footF.x).toBeCloseTo(kick.hitbox.x + kick.hitbox.w / 2);
    expect(Math.abs(p.handF.x - rest.handF.x)).toBeLessThan(20);
  });

  it('knockdown lies flat and hitstun leans back', () => {
    const kd = poseFor(inp({ state: St.Knockdown, stateT: 30, knockdown: true }), BRAK);
    expect(kd.down).toBe(true);
    expect(kd.head.y).toBeGreaterThan(-40);
    const hit = poseFor(inp({ state: St.Hitstun, stateT: 5, hitstun: true }), BRAK);
    expect(hit.lean).toBeLessThan(0);
    expect(hit.down).toBe(false);
  });

  it('getup interpolates from lying to standing', () => {
    const early = poseFor(inp({ state: St.Getup, stateT: 1 }), SABLE);
    const late = poseFor(inp({ state: St.Getup, stateT: 14 }), SABLE);
    expect(early.head.y).toBeGreaterThan(late.head.y);
    expect(late.footF.y).toBe(0);
  });

  it('jumping tucks the feet off the floor', () => {
    const p = poseFor(inp({ state: St.Jump, airY: 40, vy: 5 }), KAEL);
    expect(p.footF.y).toBeLessThan(0);
    expect(p.footB.y).toBeLessThan(0);
  });

  it('builds differ by archetype', () => {
    expect(buildFor(BRAK).torso).toBeGreaterThan(buildFor(KAEL).torso);
    expect(buildFor(SABLE).torso).toBeLessThan(buildFor(KAEL).torso);
  });

  it('reads pose inputs from a state snapshot', () => {
    const s = createState(1);
    const b = pbase(0);
    s[b + P_STATE] = St.Attack;
    s[b + P_STATE_T] = 3;
    s[b + P_MOVE] = 0;
    s[b + P_Y] = 64 * 12;
    s[b + P_VY] = -64 * 2;
    const i = poseInputFromState(s, 0, KAEL);
    expect(i.move).toBe(KAEL.moves[0]);
    expect(i.airY).toBe(12);
    expect(i.vy).toBe(-2);
    expect(i.stateT).toBe(3);
  });
});

describe('mixPose', () => {
  const A = poseFor(inp({ stateT: 7 }), KAEL);
  const B = poseFor(inp({ state: St.Crouch, crouch: true, stateT: 4 }), KAEL);

  it('returns the endpoints exactly at t=0 and t=1', () => {
    expect(mixPose(A, B, 0)).toEqual(A);
    expect(mixPose(A, B, 1)).toEqual(B);
  });

  it('places every joint between the two poses at t=0.5', () => {
    const m = mixPose(A, B, 0.5);
    for (const k of ['head', 'neck', 'hip', 'handF', 'handB', 'footF', 'footB'] as const) {
      expect(m[k].x).toBeCloseTo((A[k].x + B[k].x) / 2, 6);
      expect(m[k].y).toBeCloseTo((A[k].y + B[k].y) / 2, 6);
    }
    expect(m.lean).toBeCloseTo((A.lean + B.lean) / 2, 6);
  });

  it('switches the lying flag at the halfway point instead of blending it', () => {
    const down = poseFor(inp({ state: St.Knockdown, knockdown: true, stateT: 20 }), KAEL);
    expect(down.down).toBe(true);
    expect(mixPose(A, down, 0.4).down).toBe(false);
    expect(mixPose(A, down, 0.6).down).toBe(true);
  });

  it('moves a joint monotonically as t grows, so a blended frame never overshoots', () => {
    const xs = [0, 0.25, 0.5, 0.75, 1].map((t) => mixPose(A, B, t).hip.y);
    const rising = B.hip.y > A.hip.y;
    for (let i = 1; i < xs.length; i++) expect(rising ? xs[i]! > xs[i - 1]! : xs[i]! < xs[i - 1]!).toBe(true);
  });
});
