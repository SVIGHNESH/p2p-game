import { ACTION_BIT, ACTIONS, type Bindings } from './bindings.js';
import { axisHeld } from './axis.js';
import { LATCH_MASK } from './latch.js';

/**
 * Polled input (SPEC 5.1): keys are tracked as a held-set and the bitmask is sampled once per
 * tick. Gamepads are read from navigator.getGamepads() at sample time. Pad 0 -> P1, pad 1 -> P2.
 */
export class InputPoller {
  private readonly held = new Set<string>();
  /** Attack keys pressed since the last sample(), so a sub-frame tap still reaches the sim. */
  private readonly tapped = new Set<string>();
  private bindings: [Bindings, Bindings];
  /** Last pad-derived mask per player, so stick directions get release hysteresis. */
  private padPrev: [number, number] = [0, 0];

  constructor(bindings: [Bindings, Bindings]) {
    this.bindings = bindings;
  }

  setBindings(b: [Bindings, Bindings]): void {
    this.bindings = b;
  }

  /**
   * Listen for key events on `target`.
   *
   * `onEdge` is called right after a keydown or keyup has changed the held set, so the owner can
   * sample and forward the new bitmask immediately instead of waiting for the next animation frame.
   * A key pressed just after a frame was sampled would otherwise sit unseen for up to a whole
   * display frame (~16 ms) before the Worker's next tick could act on it; flushing on the edge cuts
   * that dead time to a postMessage. The Worker still ticks on its own fixed clock, so this changes
   * only how fresh the input it reads is, never when or how often it steps.
   */
  attach(target: Window = window, onEdge?: () => void): () => void {
    const down = (e: KeyboardEvent) => {
      if (e.repeat) return;
      this.held.add(e.code);
      this.tapped.add(e.code);
      if (this.isBound(e.code)) e.preventDefault();
      onEdge?.();
    };
    const up = (e: KeyboardEvent) => { if (this.held.delete(e.code)) onEdge?.(); };
    const blur = () => { this.held.clear(); this.tapped.clear(); };
    target.addEventListener('keydown', down);
    target.addEventListener('keyup', up);
    target.addEventListener('blur', blur);
    return () => {
      target.removeEventListener('keydown', down);
      target.removeEventListener('keyup', up);
      target.removeEventListener('blur', blur);
    };
  }

  private isBound(code: string): boolean {
    return this.bindings.some((b) => ACTIONS.some((a) => b[a] === code));
  }

  /** Sample both players' bitmasks. */
  sample(): [number, number] {
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    const out: [number, number] = [this.samplePlayer(0, pads[0] ?? null), this.samplePlayer(1, pads[1] ?? null)];
    this.tapped.clear();
    return out;
  }

  private samplePlayer(p: 0 | 1, pad: Gamepad | null): number {
    let mask = 0;
    const b = this.bindings[p];
    for (const a of ACTIONS) {
      if (this.held.has(b[a])) mask |= ACTION_BIT[a];
      else if (this.tapped.has(b[a])) mask |= ACTION_BIT[a] & LATCH_MASK;
    }
    if (pad) {
      const pm = padMask(pad, this.padPrev[p]);
      this.padPrev[p] = pm;
      mask |= pm;
    } else this.padPrev[p] = 0;
    return mask;
  }
}

/**
 * Standard mapping: dpad/left stick = directions, X/Y = punches, A/B = kicks (face buttons 2,3 / 0,1).
 *
 * `prev` is the mask this same pad produced last sample; it selects the release threshold for the
 * stick axes. It defaults to 0, so a one-shot caller gets the plain AXIS_ON behaviour.
 */
export function padMask(pad: Gamepad, prev = 0): number {
  let m = 0;
  const btn = (i: number) => (pad.buttons[i]?.pressed ?? false);
  const ax = pad.axes[0] ?? 0;
  const ay = pad.axes[1] ?? 0;
  const axis = (v: number, sign: 1 | -1, bit: number) => axisHeld(v, sign, (prev & bit) !== 0);
  if (btn(12) || axis(ay, -1, ACTION_BIT.up)) m |= ACTION_BIT.up;
  if (btn(13) || axis(ay, 1, ACTION_BIT.down)) m |= ACTION_BIT.down;
  if (btn(14) || axis(ax, -1, ACTION_BIT.left)) m |= ACTION_BIT.left;
  if (btn(15) || axis(ax, 1, ACTION_BIT.right)) m |= ACTION_BIT.right;
  if (btn(2)) m |= ACTION_BIT.LP;
  if (btn(3)) m |= ACTION_BIT.RP;
  if (btn(0)) m |= ACTION_BIT.LK;
  if (btn(1)) m |= ACTION_BIT.RK;
  return m;
}
