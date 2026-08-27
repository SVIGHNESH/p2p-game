/**
 * Boot checks behind the Loading screen. All art and audio are procedural, so there are no
 * atlases to fetch: the real startup cost is the web fonts, the sim Worker module (sim + netcode
 * chunks) and confirming WebGL exists. Each step is a promise that resolves with a status so the
 * screen can show progress and surface a hard failure instead of a blank arena later.
 */
export interface BootStep {
  id: 'fonts' | 'worker' | 'gpu';
  label: string;
  /** Resolves to null on success, or a user-facing failure message. Never rejects. */
  run: () => Promise<string | null>;
}

export interface BootStatus {
  /** Steps finished (ok or failed). */
  done: number;
  total: number;
  /** The step currently running, or null once everything has finished. */
  current: string | null;
  /** First hard failure (WebGL / Worker); fonts falling back to system faces is not a failure. */
  error: string | null;
}

/** Race `p` against a timeout; the boot must never hang on a slow CDN. */
export function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, () => { clearTimeout(t); resolve(fallback); });
  });
}

export const FONT_TIMEOUT_MS = 3000;
export const WORKER_TIMEOUT_MS = 8000;

/** Load the display and UI faces so the Title never paints in a fallback font first. */
export function fontsStep(fonts: Pick<FontFaceSet, 'load'> | undefined = globalThis.document?.fonts): BootStep {
  return {
    id: 'fonts', label: 'Fonts',
    run: async () => {
      if (!fonts) return null;
      const all = Promise.all(['700 48px "Bebas Neue"', '400 16px "Inter"', '600 16px "Inter"'].map((f) => fonts.load(f)));
      await withTimeout(all, FONT_TIMEOUT_MS, []);
      return null; // Fallback faces are acceptable; a missing CDN must not block play.
    },
  };
}

/** Spawn the sim Worker once so its module is compiled and cached before the first fight. */
export function workerStep(spawn: () => Worker): BootStep {
  return {
    id: 'worker', label: 'Simulation',
    run: () => new Promise<string | null>((resolve) => {
      let w: Worker;
      try { w = spawn(); } catch (e) { resolve(`Web Workers unavailable: ${e instanceof Error ? e.message : String(e)}`); return; }
      const finish = (msg: string | null) => { clearTimeout(t); w.terminate(); resolve(msg); };
      const t = setTimeout(() => finish('The simulation worker did not start (timed out).'), WORKER_TIMEOUT_MS);
      w.onmessage = (ev: MessageEvent<{ type: string }>) => { if (ev.data?.type === 'ready') finish(null); };
      w.onerror = (ev) => finish(`The simulation worker failed to load: ${ev.message || 'unknown error'}`);
      w.postMessage({ type: 'ping' });
    }),
  };
}

/** Confirm a WebGL context can be created; Pixi needs one and its own failure is late and opaque. */
export function gpuStep(create: () => unknown = () => { const c = document.createElement('canvas'); return c.getContext('webgl2') ?? c.getContext('webgl'); }): BootStep {
  return {
    id: 'gpu', label: 'Renderer',
    run: async () => {
      try { return create() ? null : 'WebGL is disabled or unsupported in this browser.'; }
      catch (e) { return `WebGL check failed: ${e instanceof Error ? e.message : String(e)}`; }
    },
  };
}

/** Run steps in order, reporting after each; resolves with the final status. */
export async function runBoot(steps: BootStep[], report: (s: BootStatus) => void): Promise<BootStatus> {
  const status: BootStatus = { done: 0, total: steps.length, current: null, error: null };
  for (const step of steps) {
    status.current = step.label;
    report({ ...status });
    const err = await step.run();
    status.done++;
    if (err && !status.error) status.error = err;
    report({ ...status });
  }
  status.current = null;
  report({ ...status });
  return status;
}
