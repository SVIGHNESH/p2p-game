import { readFileSync } from 'node:fs';
import { parseCharacter, type Character } from '../src/character.js';
import { xorshift32 } from '../src/fixed.js';

export function loadChar(id: string): Character {
  return parseCharacter(JSON.parse(readFileSync(new URL(`../characters/${id}.json`, import.meta.url), 'utf8')));
}
export const KAEL = loadChar('kael');
export const BRAK = loadChar('brak');
export const SABLE = loadChar('sable');

/** Deterministic random input stream; mostly held directions with bursts of buttons. */
export function randomInputs(seed: number, frames: number): Uint16Array {
  const out = new Uint16Array(frames * 2);
  let r = seed | 0 || 1;
  for (let i = 0; i < frames * 2; i++) {
    r = xorshift32(r);
    // bias: 50% chance keep previous input for smoother holds
    if (i >= 2 && (r & 1)) { out[i] = out[i - 2]!; continue; }
    out[i] = (r >>> 8) & 0xff;
  }
  return out;
}
