import type { Replay } from '@gamep2p/netcode';
import { CHARACTER_IDS } from './match.js';

/** File name for a replay: characters, seed and frame count, e.g. `kael-vs-brak-1a2b3c4d-5400f.json`. */
export function replayFileName(r: Replay): string {
  const name = (i: number) => CHARACTER_IDS[i] ?? `c${i}`;
  const seed = (r.seed >>> 0).toString(16).padStart(8, '0');
  return `${name(r.characters[0])}-vs-${name(r.characters[1])}-${seed}-${r.inputs.length >> 1}f.json`;
}

/** Compact JSON: one line of metadata, inputs as a flat array (2 x u16 per frame). */
export function serializeReplay(r: Replay): string {
  return JSON.stringify(r);
}

/** Trigger a browser download of the replay as a JSON file. */
export function downloadReplay(r: Replay): void {
  const blob = new Blob([serializeReplay(r)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = replayFileName(r);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
