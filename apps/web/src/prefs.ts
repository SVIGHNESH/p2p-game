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
