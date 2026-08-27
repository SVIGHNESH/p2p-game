import { describe, expect, it } from 'vitest';
import { superState, superThreshold } from '../src/ui/superMeter.js';
import { CHARACTERS } from '../src/match.js';

const NO_SUPER = { ...(CHARACTERS['kael'] as Record<string, unknown>) };

describe('superThreshold', () => {
  it('reads the threshold out of the shipped characters', () => {
    for (const id of ['kael', 'brak', 'sable']) {
      expect(superThreshold(CHARACTERS[id])).toBe(0.25);
    }
  });

  it('returns null when a character has no super', () => {
    const moves = (NO_SUPER['moves'] as Record<string, unknown>[]).map((m) => {
      const { requiresHpBelowPct: _drop, ...rest } = m;
      return rest;
    });
    expect(superThreshold({ ...NO_SUPER, moves })).toBeNull();
  });

  it('picks the most generous threshold when a character has several supers', () => {
    const moves = CHARACTERS['kael'] as Record<string, unknown>;
    const list = (moves['moves'] as Record<string, unknown>[]);
    const sup = list.find((m) => m['requiresHpBelowPct'] !== undefined)!;
    const extra = { ...sup, name: 'second_super', requiresHpBelowPct: 40 };
    expect(superThreshold({ ...moves, moves: [...list, extra] })).toBe(0.4);
  });
});

describe('superState', () => {
  it('is none without a super', () => {
    expect(superState(0.1, null)).toBe('none');
  });

  it('unlocks at the threshold, matching the sim gate', () => {
    expect(superState(0.26, 0.25)).toBe('locked');
    expect(superState(0.25, 0.25)).toBe('ready');
    expect(superState(0.05, 0.25)).toBe('ready');
  });

  it('does not arm a dead fighter', () => {
    expect(superState(0, 0.25)).toBe('locked');
  });
});
