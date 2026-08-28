import { axisHeld } from './axis.js';

/**
 * Gamepad menu navigation (SPEC 5.1 "gamepad-first menus"). Reads the standard mapping into a small
 * button set and reports rising edges only, so a held button fires once. Pad 0 -> P1, pad 1 -> P2.
 *
 * Directions are the exception: a keyboard menu auto-repeats because the browser repeats `keydown`,
 * so holding a stick had to be tap-tap-tap while holding an arrow key glided. The four direction
 * bits therefore get their own delayed auto-repeat (DAS/ARR), which is the only stateful, time-aware
 * part of this module.
 */
export const NAV = { up: 1, down: 2, left: 4, right: 8, ok: 16, back: 32 } as const;
export type NavMask = number;

/** Bits that auto-repeat while held. `ok`/`back` never do - a held A must not confirm twice. */
export const NAV_REPEAT = NAV.up | NAV.down | NAV.left | NAV.right;

/** Delay before a held direction starts repeating (delayed auto-shift). */
export const DAS_MS = 400;
/** Interval between repeats once it has started (auto-repeat rate). */
export const ARR_MS = 90;

/**
 * Standard mapping: dpad/left stick = directions, A/X = ok, B/Y = back.
 *
 * `prev` is the mask this pad produced last poll; it selects the stick release threshold (see
 * `axisHeld`) so a stick resting on the deadzone edge cannot chatter the cursor. It defaults to 0,
 * which is the plain AXIS_ON behaviour.
 */
export function padNavMask(pad: Gamepad | null | undefined, prev = 0): NavMask {
  if (!pad) return 0;
  const btn = (i: number) => pad.buttons[i]?.pressed ?? false;
  const ax = pad.axes[0] ?? 0, ay = pad.axes[1] ?? 0;
  const axis = (v: number, sign: 1 | -1, bit: number) => axisHeld(v, sign, (prev & bit) !== 0);
  let m = 0;
  if (btn(12) || axis(ay, -1, NAV.up)) m |= NAV.up;
  if (btn(13) || axis(ay, 1, NAV.down)) m |= NAV.down;
  if (btn(14) || axis(ax, -1, NAV.left)) m |= NAV.left;
  if (btn(15) || axis(ax, 1, NAV.right)) m |= NAV.right;
  if (btn(0) || btn(2)) m |= NAV.ok;
  if (btn(1) || btn(3)) m |= NAV.back;
  return m;
}

/**
 * Edge detector: returns the buttons that went down since the previous call for each pad slot, plus
 * any direction that has been held past its next repeat deadline.
 *
 * `now` is a monotonic millisecond clock supplied by the caller. It defaults to 0 so a caller that
 * only wants rising edges (and every existing test) sees no repeats at all: with a constant clock no
 * deadline is ever reached.
 */
export class PadEdges {
  private prev: number[] = [];
  /** Per pad, per direction bit: the timestamp at which the held direction fires again. */
  private due: Array<Record<number, number>> = [];

  next(pads: ArrayLike<Gamepad | null> = navigator.getGamepads?.() ?? [], now = 0): number[] {
    const out: number[] = [];
    for (let i = 0; i < pads.length; i++) {
      const prev = this.prev[i] ?? 0;
      const nowMask = padNavMask(pads[i], prev);
      let fired = nowMask & ~prev;
      const due = (this.due[i] ??= {});
      for (const bit of [NAV.up, NAV.down, NAV.left, NAV.right]) {
        if (!(nowMask & bit)) { delete due[bit]; continue; }
        if (fired & bit) { due[bit] = now + DAS_MS; continue; }
        const at = due[bit];
        // A direction held from before the first timed call has no deadline yet; give it a full DAS.
        if (at === undefined) { due[bit] = now + DAS_MS; continue; }
        if (now >= at) { fired |= bit; due[bit] = now + ARR_MS; }
      }
      out[i] = fired;
      this.prev[i] = nowMask;
    }
    return out;
  }
}

/**
 * Poll pads every `ms` and call `on(pressedPerPad)` when any pad has a rising edge or a repeat.
 * The interval doubles as the menu's input latency, so it tracks a display frame rather than the
 * 50 ms it used to sit at. Returns a stop function.
 */
export function pollPads(on: (pressed: number[]) => void, ms = 16): () => void {
  if (typeof navigator === 'undefined' || !navigator.getGamepads) return () => {};
  const edges = new PadEdges();
  const clock = () => (typeof performance !== 'undefined' ? performance.now() : 0);
  const id = setInterval(() => {
    const pressed = edges.next(undefined, clock());
    if (pressed.some((p) => p)) on(pressed);
  }, ms);
  return () => clearInterval(id);
}
