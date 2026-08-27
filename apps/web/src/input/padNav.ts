/**
 * Gamepad menu navigation (SPEC 5.1 "gamepad-first menus"). Reads the standard mapping into a small
 * button set and reports rising edges only, so a held button fires once. Pad 0 -> P1, pad 1 -> P2.
 */
export const NAV = { up: 1, down: 2, left: 4, right: 8, ok: 16, back: 32 } as const;
export type NavMask = number;

/** Standard mapping: dpad/left stick (deadzone 0.5) = directions, A/X = ok, B/Y = back. */
export function padNavMask(pad: Gamepad | null | undefined): NavMask {
  if (!pad) return 0;
  const btn = (i: number) => pad.buttons[i]?.pressed ?? false;
  const ax = pad.axes[0] ?? 0, ay = pad.axes[1] ?? 0;
  let m = 0;
  if (btn(12) || ay < -0.5) m |= NAV.up;
  if (btn(13) || ay > 0.5) m |= NAV.down;
  if (btn(14) || ax < -0.5) m |= NAV.left;
  if (btn(15) || ax > 0.5) m |= NAV.right;
  if (btn(0) || btn(2)) m |= NAV.ok;
  if (btn(1) || btn(3)) m |= NAV.back;
  return m;
}

/** Edge detector: returns the buttons that went down since the previous call for each pad slot. */
export class PadEdges {
  private prev: number[] = [];
  next(pads: ArrayLike<Gamepad | null> = navigator.getGamepads?.() ?? []): number[] {
    const out: number[] = [];
    for (let i = 0; i < pads.length; i++) {
      const now = padNavMask(pads[i]);
      out[i] = now & ~(this.prev[i] ?? 0);
      this.prev[i] = now;
    }
    return out;
  }
}

/** Poll pads every `ms` and call `on(pressedPerPad)` when any pad has a rising edge. Returns a stop function. */
export function pollPads(on: (pressed: number[]) => void, ms = 50): () => void {
  if (typeof navigator === 'undefined' || !navigator.getGamepads) return () => {};
  const edges = new PadEdges();
  const id = setInterval(() => {
    const pressed = edges.next();
    if (pressed.some((p) => p)) on(pressed);
  }, ms);
  return () => clearInterval(id);
}
