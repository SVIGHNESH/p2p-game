import { motion } from 'motion/react';
import { durationLabel, tallyRows, type MatchTally } from './matchStats.js';

/**
 * Post-match stat strip under the winner's name: rounds, damage dealt and the longest combo for
 * each side, plus how long the match ran. Purely a readout of `matchStats.ts`.
 */
export function MatchSummary({ tally, p1, p2 }: { tally: MatchTally; p1: string; p2: string }) {
  return (
    <motion.div
      data-testid="match-summary" data-duration={tally.frames}
      className="mx-auto mt-8 w-[min(560px,80vw)] border-y border-white/15 py-4"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.4, delay: 0.25 }}
    >
      <div className="grid grid-cols-3 items-center text-xs uppercase tracking-[0.3em]">
        <div className="display text-left text-2xl tracking-normal text-p1">{p1}</div>
        <div className="text-mist">
          <div className="display text-2xl tracking-normal text-white/80">{durationLabel(tally.frames)}</div>
          <div className="mt-1 text-[10px] tracking-[0.3em]">Time</div>
        </div>
        <div className="display text-right text-2xl tracking-normal text-p2">{p2}</div>
      </div>
      {tallyRows(tally).map((r) => (
        <div key={r.label} data-testid={`tally-${r.label.split(' ')[0]!.toLowerCase()}`} className="mt-2 grid grid-cols-3 items-baseline">
          <div className="display text-left text-3xl text-p1" data-side="0">{r.p1}</div>
          <div className="text-[10px] uppercase tracking-[0.3em] text-mist">{r.label}</div>
          <div className="display text-right text-3xl text-p2" data-side="1">{r.p2}</div>
        </div>
      ))}
    </motion.div>
  );
}
