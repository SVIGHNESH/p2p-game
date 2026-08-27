import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { fontsStep, gpuStep, runBoot, workerStep, type BootStatus } from '../boot.js';

/** Shortest time the screen stays up so the bar reads as a bar, not a flash. */
export const LOADING_MIN_MS = 600;

/**
 * Boot screen: runs the font / worker / WebGL checks with a progress bar and hands off to the
 * Title. A hard failure (no WebGL, worker refused) stays on screen with the message and a retry.
 */
export function Loading({ done }: { done: () => void }) {
  const [status, setStatus] = useState<BootStatus>({ done: 0, total: 3, current: null, error: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    const started = performance.now();
    const steps = [
      fontsStep(),
      gpuStep(),
      workerStep(() => new Worker(new URL('../worker/sim.worker.ts', import.meta.url), { type: 'module' })),
    ];
    runBoot(steps, (s) => { if (live) setStatus(s); }).then((s) => {
      if (!live || s.error) return;
      const wait = Math.max(0, LOADING_MIN_MS - (performance.now() - started));
      setTimeout(() => { if (live) done(); }, wait);
    });
    return () => { live = false; };
  }, [done, attempt]);

  const pct = Math.round((status.done / status.total) * 100);
  return (
    <div className="title-bg relative h-full w-full overflow-hidden" data-testid="loading" data-error={status.error ? 'true' : 'false'}>
      <div className="scanlines absolute inset-0 opacity-70" />
      <div className="relative z-10 flex h-full flex-col items-center justify-center gap-8">
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }} className="display text-[clamp(72px,12vw,160px)] leading-[0.85] text-white">
          GAME<span className="text-gold">P2P</span>
        </motion.div>
        <div className="w-[min(520px,70vw)]">
          <div className="h-[6px] w-full overflow-hidden rounded-sm bg-white/10">
            <motion.div className="h-full bg-gold" style={{ boxShadow: '0 0 14px rgba(245,197,66,0.7)' }} animate={{ width: `${pct}%` }} transition={{ duration: 0.25, ease: 'easeOut' }} />
          </div>
          <div className="mt-3 flex justify-between text-xs uppercase tracking-[0.3em] text-mist">
            <span data-testid="loading-step">{status.error ? 'Startup failed' : status.current ?? 'Ready'}</span>
            <span>{pct}%</span>
          </div>
        </div>
        {status.error && (
          <div className="flex flex-col items-center gap-4 text-center">
            <div data-testid="loading-error" className="max-w-[60vw] text-sm text-p1">{status.error}</div>
            <button className="display cursor-pointer border border-white/25 px-6 py-2 text-2xl text-white hover:border-gold hover:text-gold" onClick={() => setAttempt((a) => a + 1)}>RETRY</button>
          </div>
        )}
      </div>
    </div>
  );
}
