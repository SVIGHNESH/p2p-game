import { describe, expect, it } from 'vitest';
import { damageLabel, durationLabel, statsInit, statsStep, tallyRows, type MatchTally } from '../src/ui/matchStats.js';
import type { HudState } from '../src/match.js';

const hud = (o: Partial<HudState>): HudState => ({
  frame: 0, hp: [1, 1], wins: [0, 0], round: 1, timer: 99, phase: 1, combo: [0, 0], matchWinner: -1, hitstop: 0, ...o,
});

const fold = (frames: HudState[]): MatchTally => frames.reduce(statsStep, statsInit());

describe('matchStats', () => {
  it('credits a health drop to the other side', () => {
    const t = fold([hud({ frame: 1 }), hud({ frame: 2, hp: [0.8, 1] }), hud({ frame: 3, hp: [0.8, 0.7] })]);
    expect(t.damage[0]).toBeCloseTo(0.3);
    expect(t.damage[1]).toBeCloseTo(0.2);
  });

  it('does not credit a round-reset refill', () => {
    const t = fold([hud({ frame: 1, hp: [0.2, 1] }), hud({ frame: 2, hp: [1, 1], wins: [0, 1] }), hud({ frame: 3, hp: [1, 1], wins: [0, 1] })]);
    // Only the first drop (the KO itself) is credited; the refill that follows it is not.
    expect(t.damage[1]).toBeCloseTo(0.8);
    expect(t.rounds).toEqual([0, 1]);
  });

  it('keeps the longest combo, not the last', () => {
    const t = fold([hud({ frame: 1, combo: [4, 0] }), hud({ frame: 2, combo: [0, 2] })]);
    expect(t.maxCombo).toEqual([4, 2]);
  });

  it('never winds the frame counter back on a rollback or seek', () => {
    expect(fold([hud({ frame: 900 }), hud({ frame: 890 })]).frames).toBe(900);
  });

  it('returns the same object when nothing it tracks moved', () => {
    const a = statsStep(statsInit(), hud({ frame: 10 }));
    expect(statsStep(a, hud({ frame: 10, timer: 98 }))).toBe(a);
  });

  it('formats duration and damage', () => {
    expect(durationLabel(0)).toBe('0:00');
    expect(durationLabel(59)).toBe('0:00');
    expect(durationLabel(60 * 65)).toBe('1:05');
    expect(damageLabel(1.475)).toBe('148%');
    expect(damageLabel(-0.1)).toBe('0%');
  });

  it('renders three labelled rows', () => {
    const rows = tallyRows({ rounds: [2, 1], maxCombo: [5, 3], damage: [1.2, 0.9], frames: 0, hp: [1, 1] });
    expect(rows.map((r) => r.label)).toEqual(['Rounds', 'Damage', 'Best combo']);
    expect(rows.map((r) => [r.p1, r.p2])).toEqual([['2', '1'], ['120%', '90%'], ['5', '3']]);
  });
});
