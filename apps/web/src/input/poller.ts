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
  /** Newest polled pad mask per player (only meaningful once `pollPads` has run). */
  private padLive: [number, number] = [0, 0];
  /** Pad attack presses seen between two sample() calls, mirroring `tapped` for the keyboard. */
  private padPending: [number, number] = [0, 0];
  /** True once an owner drives the pad poll, so sample() stops reading the pads itself. */
  private padDriven = false;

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
    const blur = () => { if (this.releaseAll()) onEdge?.(); };
    const doc = (target as Window).document as Document | undefined;
    const hide = () => { if (doc?.hidden) blur(); };
    target.addEventListener('keydown', down);
    target.addEventListener('keyup', up);
    target.addEventListener('blur', blur);
    doc?.addEventListener('visibilitychange', hide);
    // Pads have no events, so they get their own sub-frame poll (see PAD_POLL_MS).
    const timer = padsAvailable()
      ? setInterval(() => { if (this.pollPads()) onEdge?.(); }, PAD_POLL_MS)
      : null;
    return () => {
      if (timer !== null) clearInterval(timer);
      target.removeEventListener('keydown', down);
      target.removeEventListener('keyup', up);
      target.removeEventListener('blur', blur);
      doc?.removeEventListener('visibilitychange', hide);
    };
  }

  /**
   * Drop every held key and pad button, as if the player let go of everything.
   *
   * Called when the window loses focus or the tab is hidden. Without it the sim keeps reading the
   * last mask that was sent: the browser delivers no keyup for a key that was down when focus left,
   * and a hidden tab gets no animation frames, so a held direction or button would be repeated for
   * the entire time the player is away (walking into the corner, or mashing an attack, in an online
   * match that cannot pause). Returns true when something was actually released, so the caller can
   * flush the cleared mask immediately.
   */
  releaseAll(): boolean {
    const any = this.held.size > 0 || this.tapped.size > 0
      || this.padPrev.some((m) => m !== 0) || this.padLive.some((m) => m !== 0) || this.padPending.some((m) => m !== 0);
    this.held.clear();
    this.tapped.clear();
    this.padPrev = [0, 0];
    this.padLive = [0, 0];
    this.padPending = [0, 0];
    return any;
  }

  private isBound(code: string): boolean {
    return this.bindings.some((b) => ACTIONS.some((a) => b[a] === code));
  }

  /**
   * Read both pads once, ahead of the next sample().
   *
   * Returns true when either pad's mask changed, so the owner can flush the new input to the sim
   * immediately - the keyboard already does that from its key events, and without this the pad was
   * a whole display frame slower for no reason other than having no events to listen to.
   *
   * Attack bits that go 0 -> 1 here are latched into `padPending`, so a tap that starts and ends
   * between two frames still reaches the sim exactly like a tapped key does.
   */
  pollPads(pads: readonly (Gamepad | null)[] = currentPads()): boolean {
    this.padDriven = true;
    let changed = false;
    for (const p of [0, 1] as const) {
      const g = pads[p] ?? null;
      const pm = g ? padMask(g, this.padPrev[p]) : 0;
      this.padPending[p] |= pm & ~this.padPrev[p] & LATCH_MASK;
      if (pm !== this.padPrev[p]) changed = true;
      this.padPrev[p] = pm;
      this.padLive[p] = pm;
    }
    return changed;
  }

  /** Sample both players' bitmasks. */
  sample(): [number, number] {
    const pads = this.padDriven ? [] : currentPads();
    const out: [number, number] = [this.samplePlayer(0, pads[0] ?? null), this.samplePlayer(1, pads[1] ?? null)];
    this.tapped.clear();
    this.padPending = [0, 0];
    return out;
  }

  private samplePlayer(p: 0 | 1, pad: Gamepad | null): number {
    let mask = 0;
    const b = this.bindings[p];
    for (const a of ACTIONS) {
      if (this.held.has(b[a])) mask |= ACTION_BIT[a];
      else if (this.tapped.has(b[a])) mask |= ACTION_BIT[a] & LATCH_MASK;
    }
    if (this.padDriven) return mask | this.padLive[p] | this.padPending[p];
    if (pad) {
      const pm = padMask(pad, this.padPrev[p]);
      this.padPrev[p] = pm;
      mask |= pm;
    } else this.padPrev[p] = 0;
    return mask;
  }
}

/**
 * Pad poll interval while a match is running.
 *
 * Well under a display frame: the Gamepad API exposes only the *current* button state, so the only
 * way to catch a press that begins and ends inside one frame is to look more often than once a
 * frame. Four milliseconds costs a couple of array reads and bounds the pad's extra input latency
 * at roughly a quarter of the keyboard's event-driven path.
 */
export const PAD_POLL_MS = 4;

/** Current gamepads, or an empty list where the API is missing (Workers, tests, old browsers). */
function currentPads(): readonly (Gamepad | null)[] {
  return padsAvailable() ? navigator.getGamepads() : [];
}

function padsAvailable(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function';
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
