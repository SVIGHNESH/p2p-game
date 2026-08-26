import type { Replay } from '@gamep2p/netcode';
import { CHARACTER_IDS, type CharacterId } from './match.js';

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

/** Frame cap for loaded files: 1 hour at 60 Hz, well above any 3-round match. */
const MAX_REPLAY_FRAMES = 60 * 60 * 60;

/** Parse and validate a replay file; throws with a user-readable message on bad input. */
export function parseReplayFile(text: string): Replay {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error('not a JSON file'); }
  if (typeof raw !== 'object' || raw === null) throw new Error('not a replay file');
  const r = raw as Record<string, unknown>;
  if (r['version'] !== 1) throw new Error('unsupported replay version');
  const u32 = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
  if (!u32(r['seed'])) throw new Error('bad seed');
  const chars = r['characters'];
  if (!Array.isArray(chars) || chars.length !== 2 || !chars.every((c) => Number.isInteger(c) && c >= 0 && c < CHARACTER_IDS.length)) throw new Error('unknown character');
  if (!u32(r['stage']) || !u32(r['inputDelay'])) throw new Error('bad stage or input delay');
  const inputs = r['inputs'];
  if (!Array.isArray(inputs) || inputs.length % 2 !== 0) throw new Error('bad input stream');
  if (inputs.length > MAX_REPLAY_FRAMES * 2) throw new Error('replay too long');
  if (!inputs.every((v) => Number.isInteger(v) && v >= 0 && v <= 0xffff)) throw new Error('bad input value');
  return { version: 1, seed: r['seed'] as number, characters: [chars[0], chars[1]], stage: r['stage'] as number, inputDelay: r['inputDelay'] as number, inputs: inputs as number[] };
}

/** Character ids of a validated replay. */
export function replayCharacters(r: Replay): [CharacterId, CharacterId] {
  return [CHARACTER_IDS[r.characters[0]]!, CHARACTER_IDS[r.characters[1]]!];
}

/** Open a file picker for a replay; resolves null when the user cancels. */
export function pickReplayFile(): Promise<Replay | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.dataset['testid'] = 'replay-file';
    input.style.display = 'none';
    document.body.appendChild(input);
    const done = () => { input.remove(); window.removeEventListener('focus', onFocus); };
    // No 'cancel' event in every browser: treat regaining focus with no file as a cancel.
    const onFocus = () => setTimeout(() => { if (!input.files?.length) { done(); resolve(null); } }, 300);
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) { done(); resolve(null); return; }
      f.text().then((t) => parseReplayFile(t)).then((r) => { done(); resolve(r); }, (e: unknown) => { done(); reject(e); });
    };
    window.addEventListener('focus', onFocus);
    input.click();
  });
}

export const PLAYBACK_SPEEDS = [0.25, 0.5, 1, 2, 4] as const;

/** Next slower (-1) or faster (+1) playback speed, clamped at the ends of PLAYBACK_SPEEDS; unknown speeds restart from 1x. */
export function stepSpeed(speed: number, dir: -1 | 1): number {
  const i = PLAYBACK_SPEEDS.indexOf(speed as (typeof PLAYBACK_SPEEDS)[number]);
  const at = i < 0 ? PLAYBACK_SPEEDS.indexOf(1) : i;
  return PLAYBACK_SPEEDS[Math.min(PLAYBACK_SPEEDS.length - 1, Math.max(0, at + dir))]!;
}
