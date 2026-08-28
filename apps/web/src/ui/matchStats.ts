import type { HudState } from '../match.js';

/**
 * Post-match tally.
 *
 * The results screen used to show a winner's name and nothing else, so a match left no record of
 * how it was won: a 2-0 sweep and a round-3 comeback read identically. This module accumulates the
 * few numbers worth showing straight from the HUD snapshots the fight already produces, so nothing
 * new has to be tracked in the sim and the tally works for local, CPU, arcade, online and replay
 * playback alike.
 *
 * Everything here is pure and cosmetic. `statsStep` is fed every sim frame, so it returns the
 * previous object unchanged when nothing it tracks moved.
 */
export interface MatchTally {
  /** Rounds won, from the sim's own counters. */
  rounds: [number, number];
  /** Longest combo each side landed on the other. */
  maxCombo: [number, number];
  /** Damage dealt, in health bars (1 = a full bar); a three-round match can exceed 1. */
  damage: [number, number];
  /** Sim frames the match lasted, i.e. the last frame counter seen. */
  frames: number;
  /** Last health seen, so the next frame's drop can be attributed. Internal. */
  hp: [number, number];
}

export const statsInit = (): MatchTally => ({
  rounds: [0, 0], maxCombo: [0, 0], damage: [0, 0], frames: 0, hp: [1, 1],
});

/**
 * Fold one HUD frame into the tally.
 *
 * Damage is read as a drop in the victim's health, credited to the other side; a rise (the round
 * reset's refill, training's regen) is not credit, it only re-baselines. The frame counter is taken
 * as a maximum so a replay seek or a rollback cannot wind the clock back.
 */
export function statsStep(prev: MatchTally, hud: HudState): MatchTally {
  const d0 = prev.hp[1] - hud.hp[1];
  const d1 = prev.hp[0] - hud.hp[0];
  const damage: [number, number] = [prev.damage[0] + Math.max(0, d0), prev.damage[1] + Math.max(0, d1)];
  const maxCombo: [number, number] = [Math.max(prev.maxCombo[0], hud.combo[0]), Math.max(prev.maxCombo[1], hud.combo[1])];
  const frames = Math.max(prev.frames, hud.frame);
  const hp: [number, number] = [hud.hp[0], hud.hp[1]];
  if (
    frames === prev.frames && damage[0] === prev.damage[0] && damage[1] === prev.damage[1] &&
    maxCombo[0] === prev.maxCombo[0] && maxCombo[1] === prev.maxCombo[1] &&
    hp[0] === prev.hp[0] && hp[1] === prev.hp[1] &&
    hud.wins[0] === prev.rounds[0] && hud.wins[1] === prev.rounds[1]
  ) return prev;
  return { rounds: [hud.wins[0], hud.wins[1]], maxCombo, damage, frames, hp };
}

/** Sim frames as `m:ss` at the fixed 60 Hz tick. */
export function durationLabel(frames: number): string {
  const total = Math.max(0, Math.floor(frames / 60));
  const s = total % 60;
  return `${Math.floor(total / 60)}:${s < 10 ? '0' : ''}${s}`;
}

/** Damage in health bars as a whole percentage, e.g. 1.48 -> `148%`. */
export const damageLabel = (bars: number): string => `${Math.round(Math.max(0, bars) * 100)}%`;

export interface TallyRow { label: string; p1: string; p2: string }

/** The rows the summary strip draws, in order. */
export function tallyRows(t: MatchTally): TallyRow[] {
  return [
    { label: 'Rounds', p1: String(t.rounds[0]), p2: String(t.rounds[1]) },
    { label: 'Damage', p1: damageLabel(t.damage[0]), p2: damageLabel(t.damage[1]) },
    { label: 'Best combo', p1: String(t.maxCombo[0]), p2: String(t.maxCombo[1]) },
  ];
}
