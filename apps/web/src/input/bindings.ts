import { IN_DOWN, IN_LEFT, IN_LK, IN_LP, IN_RIGHT, IN_RK, IN_RP, IN_UP } from '@gamep2p/sim';

export type Action = 'up' | 'down' | 'left' | 'right' | 'LP' | 'RP' | 'LK' | 'RK';
export const ACTIONS: Action[] = ['up', 'down', 'left', 'right', 'LP', 'RP', 'LK', 'RK'];
export const ACTION_BIT: Record<Action, number> = {
  up: IN_UP, down: IN_DOWN, left: IN_LEFT, right: IN_RIGHT, LP: IN_LP, RP: IN_RP, LK: IN_LK, RK: IN_RK,
};

/** KeyboardEvent.code per action. */
export type Bindings = Record<Action, string>;

export const DEFAULT_P1: Bindings = {
  up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', LP: 'KeyU', RP: 'KeyI', LK: 'KeyJ', RK: 'KeyK',
};
export const DEFAULT_P2: Bindings = {
  up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
  LP: 'Numpad4', RP: 'Numpad5', LK: 'Numpad1', RK: 'Numpad2',
};

const KEY = 'gamep2p.bindings.v1';

export function loadBindings(): [Bindings, Bindings] {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const v = JSON.parse(raw) as [Bindings, Bindings];
      if (Array.isArray(v) && v.length === 2) return [{ ...DEFAULT_P1, ...v[0] }, { ...DEFAULT_P2, ...v[1] }];
    }
  } catch { /* ignore corrupt storage */ }
  return [{ ...DEFAULT_P1 }, { ...DEFAULT_P2 }];
}

export function saveBindings(b: [Bindings, Bindings]): void {
  localStorage.setItem(KEY, JSON.stringify(b));
}

/** Short label for a KeyboardEvent.code. */
export function keyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Arrow')) return { Up: '↑', Down: '↓', Left: '←', Right: '→' }[code.slice(5)] ?? code;
  if (code.startsWith('Numpad')) return 'N' + code.slice(6);
  return code;
}
