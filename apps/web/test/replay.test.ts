import { describe, expect, it } from 'vitest';
import { runReplay, type Replay } from '@gamep2p/netcode';
import { parseCharacter } from '@gamep2p/sim';
import { replayFileName, serializeReplay } from '../src/replay.js';
import { CHARACTERS } from '../src/match.js';

const r: Replay = { version: 1, seed: 0x1a2b3c4d, characters: [0, 1], stage: 0, inputDelay: 2, inputs: [0, 0, 1, 0, 0, 2] };

describe('replay file', () => {
  it('names the file by characters, seed and frame count', () => {
    expect(replayFileName(r)).toBe('kael-vs-brak-1a2b3c4d-3f.json');
    expect(replayFileName({ ...r, characters: [7, 0] })).toBe('c7-vs-kael-1a2b3c4d-3f.json');
  });

  it('round-trips through JSON and still runs offline', () => {
    const back = JSON.parse(serializeReplay(r)) as Replay;
    expect(back).toEqual(r);
    const chars = [parseCharacter(CHARACTERS['kael']), parseCharacter(CHARACTERS['brak'])] as const;
    const s = runReplay(back, [chars[0], chars[1]]);
    expect(s[0]).toBe(3);
  });
});
