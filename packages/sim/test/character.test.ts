import { describe, expect, it } from 'vitest';
import { parseCharacter } from '../src/character.js';
import { BRAK, KAEL } from './helpers.js';

describe('character schema', () => {
  it('loads shipped characters', () => {
    expect(KAEL.id).toBe('kael');
    expect(BRAK.archetype).toBe('grappler');
    expect(KAEL.moves.length).toBeGreaterThanOrEqual(10);
  });
  it('rejects invalid frame data', () => {
    const bad = { ...KAEL, moves: [{ ...KAEL.moves[0], startup: 0 }] };
    expect(() => parseCharacter(bad)).toThrow(/Invalid character/);
  });
  it('rejects unknown cancel targets', () => {
    const bad = { ...KAEL, moves: [{ ...KAEL.moves[0], cancelInto: ['nope'] }] };
    expect(() => parseCharacter(bad)).toThrow(/unknown move/);
  });
  it('rejects cancel window outside the move', () => {
    const bad = { ...KAEL, moves: [{ ...KAEL.moves[0], cancelInto: [], cancelWindow: [0, 999] }] };
    expect(() => parseCharacter(bad)).toThrow(/cancelWindow/);
  });
});
