import { describe, expect, it } from 'vitest';
import { lintCharacter, moveKind, RULES } from '../src/lint.ts';
import kael from '@gamep2p/sim/characters/kael.json';
import brak from '@gamep2p/sim/characters/brak.json';
import sable from '@gamep2p/sim/characters/sable.json';

describe('lintCharacter', () => {
  it('passes the shipped roster with no errors', () => {
    for (const [id, c] of [['kael', kael], ['brak', brak], ['sable', sable]] as const) {
      const r = lintCharacter(c, id);
      expect(r.character?.id).toBe(id);
      expect(r.issues.filter((i) => i.level === 'error')).toEqual([]);
    }
  });
  it('counts move kinds against the SPEC roster rule', () => {
    const counts = { ground: 0, air: 0, special: 0, super: 0 };
    for (const m of lintCharacter(kael).character!.moves) counts[moveKind(m)]++;
    expect(counts).toEqual({ ground: RULES.groundNormals, air: RULES.airNormals, special: RULES.specials, super: RULES.supers });
  });
  it('reports schema failures as errors without a character', () => {
    const r = lintCharacter({ ...kael, walkSpeed: -1 });
    expect(r.character).toBeUndefined();
    expect(r.issues[0]).toMatchObject({ level: 'error' });
    expect(r.issues[0]!.message).toContain('walkSpeed');
  });
  it('flags id/file mismatch, shadowed inputs, missing cancel windows and big damage', () => {
    const moves = kael.moves.map((m) => ({ ...m }));
    const jab = moves.find((m) => m.name === 'jab')!;
    const straight = moves.find((m) => m.name === 'straight')!;
    (straight as { cmd: string }).cmd = jab.cmd;
    (straight as { dir?: string }).dir = jab.dir ?? 'neutral';
    jab.damage = 999;
    delete (jab as { cancelWindow?: unknown }).cancelWindow;
    const msgs = lintCharacter({ ...kael, moves }, 'brak').issues.filter((i) => i.level === 'error').map((i) => i.message);
    expect(msgs.some((m) => m.includes('does not match file name'))).toBe(true);
    expect(msgs.some((m) => m.includes('same input as jab'))).toBe(true);
    expect(msgs.some((m) => m.includes('cancelInto without cancelWindow'))).toBe(true);
    expect(msgs.some((m) => m.includes('exceeds 35%'))).toBe(true);
  });
  it('flags a wrong roster count', () => {
    const r = lintCharacter({ ...brak, moves: brak.moves.filter((m) => !m.motion?.length).map((m) => ({ ...m, cancelInto: [] })) });
    expect(r.issues.some((i) => i.level === 'error' && i.message.includes('special moves'))).toBe(true);
  });
});
