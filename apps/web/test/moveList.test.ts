import { describe, expect, it } from 'vitest';
import { moveRows } from '../src/ui/moveList.js';
import kael from '@gamep2p/sim/characters/kael.json';
import brak from '@gamep2p/sim/characters/brak.json';

describe('moveRows', () => {
  it('renders motion notation and the universal throw', () => {
    const rows = moveRows(kael);
    const by = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(by['jab']!.input).toBe('LP');
    expect(by['hook']!.input).toBe('→ + RP');
    expect(by['air kick']!.input).toBe('air RK');
    expect(by['blitz rush']).toMatchObject({ input: '↓↘→ + LP', kind: 'special' });
    expect(by['rising dragon']).toMatchObject({ input: '→↓↘ + RP', note: 'launcher, knockdown' });
    expect(by['tornado kick']!.input).toBe('↓↙← + LK');
    expect(by['burst']).toMatchObject({ input: 'LK + RK', kind: 'super', note: '< 25% HP, launcher' });
    expect(rows.at(-1)).toMatchObject({ name: 'throw', input: 'LP + RP', kind: 'throw', damage: kael.throwDamage });
  });
  it('tags projectiles and knockdowns and lists every JSON move', () => {
    const rows = moveRows(brak);
    const by = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(by['boulder toss']!.note).toContain('projectile');
    expect(by['quake stomp']!.note).toContain('knockdown');
    expect(by['goring charge']!.input).toBe('←→ + LP');
    expect(rows.filter((r) => r.kind === 'special')).toHaveLength(3);
    expect(rows).toHaveLength(brak.moves.length + 1);
  });
});
