import { describe, expect, it } from 'vitest';
import { runReplay, type Replay } from '@gamep2p/netcode';
import { parseCharacter } from '@gamep2p/sim';
import { parseReplayFile, replayFileName, serializeReplay, stepSpeed } from '../src/replay.js';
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

describe('parseReplayFile', () => {
  it('accepts a serialized replay', () => {
    expect(parseReplayFile(serializeReplay(r))).toEqual(r);
  });

  it('rejects malformed files with a readable reason', () => {
    expect(() => parseReplayFile('{')).toThrow('not a JSON file');
    expect(() => parseReplayFile('[]')).toThrow('unsupported replay version');
    expect(() => parseReplayFile(JSON.stringify({ ...r, characters: [0, 9] }))).toThrow('unknown character');
    expect(() => parseReplayFile(JSON.stringify({ ...r, inputs: [1] }))).toThrow('bad input stream');
    expect(() => parseReplayFile(JSON.stringify({ ...r, inputs: [1, 70000] }))).toThrow('bad input value');
    expect(() => parseReplayFile(JSON.stringify({ ...r, seed: -1 }))).toThrow('bad seed');
  });
});

describe('stepSpeed', () => {
  it('walks the speed ladder and clamps at both ends', () => {
    expect(stepSpeed(1, 1)).toBe(2);
    expect(stepSpeed(2, 1)).toBe(4);
    expect(stepSpeed(4, 1)).toBe(4);
    expect(stepSpeed(1, -1)).toBe(0.5);
    expect(stepSpeed(0.25, -1)).toBe(0.25);
    expect(stepSpeed(3, 1)).toBe(2); // unknown speed restarts from 1x
  });
});
