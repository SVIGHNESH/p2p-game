import { CPU_DIFFICULTIES, type CpuDifficulty } from './worker/cpu.js';
import { MOTION_PREFS, type MotionPref } from './ui/motion.js';

/** Persisted player preferences that are not control bindings. */
const INPUT_DELAY_KEY = 'gamep2p.inputDelay.v1';
export const INPUT_DELAY_MIN = 0;
export const INPUT_DELAY_MAX = 5;
export const INPUT_DELAY_DEFAULT = 2;

/** Clamp to an integer in 0..5; anything unparseable becomes the default. */
export function clampInputDelay(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return INPUT_DELAY_DEFAULT;
  return Math.min(INPUT_DELAY_MAX, Math.max(INPUT_DELAY_MIN, Math.round(n)));
}

export function loadInputDelay(storage: Pick<Storage, 'getItem'> = localStorage): number {
  const raw = storage.getItem(INPUT_DELAY_KEY);
  return raw === null ? INPUT_DELAY_DEFAULT : clampInputDelay(raw);
}

export function saveInputDelay(v: number, storage: Pick<Storage, 'setItem'> = localStorage): number {
  const d = clampInputDelay(v);
  storage.setItem(INPUT_DELAY_KEY, String(d));
  return d;
}

const SHOW_HITBOXES_KEY = 'gamep2p.showHitboxes.v1';

/** Whether hurt/hit/push boxes are drawn outside training (training always draws them). */
export function loadShowHitboxes(storage: Pick<Storage, 'getItem'> = localStorage): boolean {
  return storage.getItem(SHOW_HITBOXES_KEY) === '1';
}

export function saveShowHitboxes(v: boolean, storage: Pick<Storage, 'setItem'> = localStorage): boolean {
  storage.setItem(SHOW_HITBOXES_KEY, v ? '1' : '0');
  return v;
}

const RENDER_SCALE_KEY = 'gamep2p.renderScale.v1';
/** Canvas backing-store scale relative to the 1280x720 logical view. 0 means "auto" (device pixel ratio, capped at 2). */
export const RENDER_SCALES = [0, 0.5, 0.75, 1, 1.5, 2] as const;
export type RenderScale = (typeof RENDER_SCALES)[number];

export function clampRenderScale(v: unknown): RenderScale {
  const n = Number(v);
  return (RENDER_SCALES as readonly number[]).includes(n) ? (n as RenderScale) : 0;
}

export function loadRenderScale(storage: Pick<Storage, 'getItem'> = localStorage): RenderScale {
  const raw = storage.getItem(RENDER_SCALE_KEY);
  return raw === null ? 0 : clampRenderScale(raw);
}

export function saveRenderScale(v: number, storage: Pick<Storage, 'setItem'> = localStorage): RenderScale {
  const s = clampRenderScale(v);
  storage.setItem(RENDER_SCALE_KEY, String(s));
  return s;
}

/** Hard ceiling on the AUTO resolution; a 4K fullscreen view would otherwise ask for 3x+. */
export const MAX_AUTO_RESOLUTION = 3;

/**
 * Resolve a stored scale to the Pixi renderer resolution.
 *
 * `fit` is the CSS scale the 1280x720 canvas is displayed at (see Fight's `fit()`). AUTO has to
 * account for it: the canvas is laid out at its logical size and then CSS-scaled up to fill the
 * window, so on a 1920x1080 window at dpr 1 every backing pixel is stretched over 1.5 screen
 * pixels and the whole game reads soft - most visibly in fullscreen. Multiplying it in makes AUTO
 * mean "one backing pixel per screen pixel". The value is quantised to quarter steps so dragging a
 * window edge does not reallocate the backing store on every resize event.
 *
 * An explicit percentage is left alone: it is a deliberate fixed multiplier of the logical view,
 * used to trade sharpness for fill rate.
 */
export function resolveRenderScale(
  scale: RenderScale,
  dpr: number = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1,
  fit = 1,
): number {
  if (scale !== 0) return scale;
  const want = (Number.isFinite(dpr) && dpr > 0 ? dpr : 1) * (Number.isFinite(fit) && fit > 0 ? fit : 1);
  const stepped = Math.ceil(want * 4) / 4;
  return Math.min(MAX_AUTO_RESOLUTION, Math.max(1, stepped));
}

export function renderScaleLabel(scale: RenderScale): string {
  return scale === 0 ? 'AUTO' : `${Math.round(scale * 100)}%`;
}

const SFX_VOLUME_KEY = 'gamep2p.sfxVolume.v1';
export const SFX_VOLUME_MIN = 0;
export const SFX_VOLUME_MAX = 10;
export const SFX_VOLUME_DEFAULT = 7;

/** Integer 0..10 volume step; unparseable values become the default. */
export function clampSfxVolume(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return SFX_VOLUME_DEFAULT;
  return Math.min(SFX_VOLUME_MAX, Math.max(SFX_VOLUME_MIN, Math.round(n)));
}

export function loadSfxVolume(storage: Pick<Storage, 'getItem'> = localStorage): number {
  const raw = storage.getItem(SFX_VOLUME_KEY);
  return raw === null ? SFX_VOLUME_DEFAULT : clampSfxVolume(raw);
}

export function saveSfxVolume(v: number, storage: Pick<Storage, 'setItem'> = localStorage): number {
  const s = clampSfxVolume(v);
  storage.setItem(SFX_VOLUME_KEY, String(s));
  return s;
}

/** Perceptual mapping of the 0..10 step to a linear gain. */
export function sfxGain(step: number): number {
  const s = clampSfxVolume(step);
  return s === 0 ? 0 : Math.pow(s / SFX_VOLUME_MAX, 2);
}

const STAGE_KEY = 'gamep2p.stage.v1';

/** Last chosen stage index (Title picker); P1's value is used online. Out-of-range values fall back to 0. */
export function loadStage(storage: Pick<Storage, 'getItem'> = localStorage, count = 3): number {
  const n = Number(storage.getItem(STAGE_KEY));
  return Number.isInteger(n) && n >= 0 && n < count ? n : 0;
}

export function saveStage(v: number, storage: Pick<Storage, 'setItem'> = localStorage): number {
  storage.setItem(STAGE_KEY, String(v));
  return v;
}

const CPU_DIFFICULTY_KEY = 'gamep2p.cpuDifficulty.v1';

/** Last chosen versus-CPU difficulty; anything unrecognised falls back to `normal`. */
export function clampCpuDifficulty(v: unknown): CpuDifficulty {
  return CPU_DIFFICULTIES.includes(v as CpuDifficulty) ? (v as CpuDifficulty) : 'normal';
}

export function loadCpuDifficulty(storage: Pick<Storage, 'getItem'> = localStorage): CpuDifficulty {
  return clampCpuDifficulty(storage.getItem(CPU_DIFFICULTY_KEY));
}

export function saveCpuDifficulty(v: unknown, storage: Pick<Storage, 'setItem'> = localStorage): CpuDifficulty {
  const d = clampCpuDifficulty(v);
  storage.setItem(CPU_DIFFICULTY_KEY, d);
  return d;
}

/** Next difficulty in the easy -> normal -> hard -> easy cycle. */
export function nextCpuDifficulty(v: CpuDifficulty): CpuDifficulty {
  return CPU_DIFFICULTIES[(CPU_DIFFICULTIES.indexOf(v) + 1) % CPU_DIFFICULTIES.length]!;
}

const MUSIC_VOLUME_KEY = 'gamep2p.musicVolume.v1';
export const MUSIC_VOLUME_MIN = 0;
export const MUSIC_VOLUME_MAX = 10;
/** Music sits under the SFX by default: it is atmosphere, not feedback. */
export const MUSIC_VOLUME_DEFAULT = 4;

/** Integer 0..10 music volume step; unparseable values become the default. */
export function clampMusicVolume(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return MUSIC_VOLUME_DEFAULT;
  return Math.min(MUSIC_VOLUME_MAX, Math.max(MUSIC_VOLUME_MIN, Math.round(n)));
}

export function loadMusicVolume(storage: Pick<Storage, 'getItem'> = localStorage): number {
  const raw = storage.getItem(MUSIC_VOLUME_KEY);
  return raw === null ? MUSIC_VOLUME_DEFAULT : clampMusicVolume(raw);
}

export function saveMusicVolume(v: number, storage: Pick<Storage, 'setItem'> = localStorage): number {
  const s = clampMusicVolume(v);
  storage.setItem(MUSIC_VOLUME_KEY, String(s));
  return s;
}

/** Perceptual mapping of the 0..10 music step to a linear gain. Music sits under the SFX at the same step. */
export function musicGain(step: number): number {
  const s = clampMusicVolume(step);
  return s === 0 ? 0 : 0.6 * Math.pow(s / MUSIC_VOLUME_MAX, 2);
}

const MOTION_KEY = 'gamep2p.motion.v1';

/** Motion preference: `auto` follows the OS, `full`/`reduced` override it. */
export function clampMotion(v: unknown): MotionPref {
  return MOTION_PREFS.includes(v as MotionPref) ? (v as MotionPref) : 'auto';
}

export function loadMotion(storage: Pick<Storage, 'getItem'> = localStorage): MotionPref {
  return clampMotion(storage.getItem(MOTION_KEY));
}

export function saveMotion(v: unknown, storage: Pick<Storage, 'setItem'> = localStorage): MotionPref {
  const m = clampMotion(v);
  storage.setItem(MOTION_KEY, m);
  return m;
}

const ARCADE_BEST_KEY = 'gamep2p.arcadeBest.v1';

/** Most bouts ever cleared in a single arcade run; shown on the Title row. */
export function loadArcadeBest(storage: Pick<Storage, 'getItem'> = localStorage): number {
  const n = Number(storage.getItem(ARCADE_BEST_KEY));
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/** Records `v` only when it beats the stored best, and returns the resulting best. */
export function saveArcadeBest(v: number, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage): number {
  const best = Math.max(loadArcadeBest(storage), Number.isInteger(v) && v > 0 ? v : 0);
  storage.setItem(ARCADE_BEST_KEY, String(best));
  return best;
}

const FULLSCREEN_KEY = 'gamep2p.fullscreen.v1';

/**
 * Whether the player wants the game fullscreen. Entering fullscreen needs a user gesture, so this
 * is a wish rather than a state: `App` re-enters on the first gesture after a reload.
 */
export function loadFullscreen(storage: Pick<Storage, 'getItem'> = localStorage): boolean {
  return storage.getItem(FULLSCREEN_KEY) === '1';
}

export function saveFullscreen(v: boolean, storage: Pick<Storage, 'setItem'> = localStorage): boolean {
  storage.setItem(FULLSCREEN_KEY, v ? '1' : '0');
  return v;
}
