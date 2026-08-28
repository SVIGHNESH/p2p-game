import { describe, it, expect } from 'vitest';
import { advanceArcade, arcadeBout, arcadeCleared, arcadeLabel, arcadeLadder, ARCADE_BOUTS } from '../src/ui/arcade.js';
import { loadArcadeBest, saveArcadeBest } from '../src/prefs.js';

function mem() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe('arcade ladder', () => {
  it('has one bout per difficulty rung and ends in a mirror match', () => {
    const l = arcadeLadder('kael');
    expect(l).toHaveLength(ARCADE_BOUTS);
    expect(l.map((b) => b.difficulty)).toEqual(['easy', 'normal', 'hard']);
    expect(l.at(-1)!.opponent).toBe('kael');
  });

  it('never opens against the player themself', () => {
    for (const p of ['kael', 'brak', 'sable'] as const) {
      expect(arcadeLadder(p)[0]!.opponent).not.toBe(p);
    }
  });

  it('is deterministic for a fighter', () => {
    expect(arcadeLadder('sable')).toEqual(arcadeLadder('sable'));
  });

  it('walks the stage list so no two early bouts share a stage', () => {
    const stages = arcadeLadder('brak').map((b) => b.stage);
    expect(new Set(stages).size).toBe(stages.length);
  });

  it('advances until the ladder is cleared', () => {
    let run: { player: 'kael'; bout: number } | null = { player: 'kael', bout: 0 };
    let n = 0;
    while (run) { n++; run = advanceArcade(run) as typeof run; }
    expect(n).toBe(ARCADE_BOUTS);
  });

  it('clamps an out-of-range bout instead of throwing', () => {
    expect(arcadeBout({ player: 'kael', bout: 99 })).toEqual(arcadeLadder('kael').at(-1));
    expect(arcadeBout({ player: 'kael', bout: -3 })).toEqual(arcadeLadder('kael')[0]);
  });

  it('labels progress from one', () => {
    expect(arcadeLabel({ player: 'kael', bout: 1 })).toBe(`Arcade - fight 2 / ${ARCADE_BOUTS}`);
  });

  it('counts a win as clearing the current bout and a loss as not', () => {
    expect(arcadeCleared({ player: 'kael', bout: 1 }, 0)).toBe(2);
    expect(arcadeCleared({ player: 'kael', bout: 1 }, 1)).toBe(1);
    expect(arcadeCleared({ player: 'kael', bout: ARCADE_BOUTS - 1 }, 0)).toBe(ARCADE_BOUTS);
  });
});

describe('arcade best record', () => {
  it('defaults to zero and only ever grows', () => {
    const s = mem();
    expect(loadArcadeBest(s)).toBe(0);
    expect(saveArcadeBest(2, s)).toBe(2);
    expect(saveArcadeBest(1, s)).toBe(2);
    expect(saveArcadeBest(3, s)).toBe(3);
    expect(loadArcadeBest(s)).toBe(3);
  });

  it('ignores junk in storage', () => {
    const s = mem();
    s.setItem('gamep2p.arcadeBest.v1', 'nope');
    expect(loadArcadeBest(s)).toBe(0);
  });
});
