import { parseCharacter } from '@gamep2p/sim';

/**
 * Supers in this game are desperation moves: they unlock only while the user is below a per-character
 * HP threshold (`requiresHpBelowPct`). Nothing in the HUD said so, so a player had no way to know the
 * move existed, let alone that it had just become available. These helpers turn the character JSON into
 * the two numbers the HUD needs: where to draw the threshold notch, and whether the super is live.
 */

/**
 * Fraction of max HP at or below which this character's super is usable, or null if it has none.
 * A character with several supers unlocks at the most generous (highest) threshold, which is the first
 * notch a player crossing downwards would meet.
 */
export function superThreshold(raw: unknown): number | null {
  const c = parseCharacter(raw);
  let best: number | null = null;
  for (const m of c.moves) {
    if (m.requiresHpBelowPct === undefined) continue;
    const frac = m.requiresHpBelowPct / 100;
    if (best === null || frac > best) best = frac;
  }
  return best;
}

export type SuperState = 'none' | 'locked' | 'ready';

/**
 * `hp` is the live 0..1 health fraction the HUD already draws. The sim gate is `hp * 100 > MAX_HP * pct`
 * -> rejected, so the super is usable exactly when the fraction is at or below the threshold, and a
 * fighter at 0 HP is dead rather than armed.
 */
export function superState(hp: number, threshold: number | null): SuperState {
  if (threshold === null) return 'none';
  if (hp <= 0) return 'locked';
  return hp <= threshold ? 'ready' : 'locked';
}
