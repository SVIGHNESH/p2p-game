import { useCallback } from 'react';
import { motion } from 'motion/react';
import { useMenu } from './useMenu.js';
import { MatchSummary } from './MatchSummary.js';
import type { MatchTally } from './matchStats.js';

interface Props {
  winner: number; p1: string; p2: string;
  rematch: (() => void) | null;
  /** Label for the rematch row; arcade uses it for "Next fight" / "Try again". */
  rematchLabel?: string | undefined;
  /** Save the match's input stream as a replay file; null when none was recorded. */
  download?: (() => void) | null;
  back: () => void;
  reason?: string | null;
  status?: string | null;
  /** Post-match tally strip; omitted where no match was played. */
  tally?: MatchTally | null;
}

export function Results({ winner, p1, p2, rematch, rematchLabel, download, back, reason, status, tally }: Props) {
  const items: Array<[string, () => void]> = [];
  if (rematch) items.push([rematchLabel ?? 'Rematch', rematch]);
  if (download) items.push(['Download replay', download]);
  items.push(['Back to title', back]);
  const onSelect = useCallback((i: number) => items[i]![1](), [items]);
  const [index] = useMenu(items.length, onSelect, back);
  const color = winner === 0 ? 'text-p1' : winner === 1 ? 'text-p2' : 'text-gold';
  const name = winner === 0 ? p1 : winner === 1 ? p2 : 'nobody';
  return (
    <div className="title-bg relative flex h-full w-full flex-col items-center justify-center">
      <div className="scanlines absolute inset-0 opacity-70" />
      <motion.div className="relative z-10 text-center" initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.5 }}>
        <div className="text-xs uppercase tracking-[0.5em] text-mist">Winner</div>
        <div className={`display text-[clamp(120px,22vw,300px)] uppercase leading-[0.85] ${color}`}>{name}</div>
        {reason && <div className="mt-2 text-xs uppercase tracking-[0.3em] text-mist">{reason}</div>}
        {tally && <MatchSummary tally={tally} p1={p1} p2={p2} />}
        <ul className="display mt-10 space-y-2 text-4xl">
          {items.map(([l], i) => (
            <li key={l} className={`menu-item cursor-pointer ${i === index ? 'active' : 'text-white/85'}`} onClick={() => onSelect(i)}>{l}</li>
          ))}
        </ul>
        {status && <div data-testid="rematch-status" className="mt-6 text-xs uppercase tracking-[0.3em] text-gold">{status}</div>}
      </motion.div>
    </div>
  );
}
