import { useCallback } from 'react';
import { motion } from 'motion/react';
import { useMenu } from './useMenu.js';

interface Props { winner: number; p1: string; p2: string; rematch: () => void; back: () => void }

export function Results({ winner, p1, p2, rematch, back }: Props) {
  const onSelect = useCallback((i: number) => (i === 0 ? rematch() : back()), [rematch, back]);
  const [index] = useMenu(2, onSelect, back);
  const color = winner === 0 ? 'text-p1' : winner === 1 ? 'text-p2' : 'text-gold';
  const name = winner === 0 ? p1 : winner === 1 ? p2 : 'nobody';
  return (
    <div className="title-bg relative flex h-full w-full flex-col items-center justify-center">
      <div className="scanlines absolute inset-0 opacity-70" />
      <motion.div className="relative z-10 text-center" initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.5 }}>
        <div className="text-xs uppercase tracking-[0.5em] text-mist">Winner</div>
        <div className={`display text-[clamp(120px,22vw,300px)] uppercase leading-[0.85] ${color}`}>{name}</div>
        <ul className="display mt-12 space-y-2 text-4xl">
          {['Rematch', 'Back to title'].map((l, i) => (
            <li key={l} className={`menu-item cursor-pointer ${i === index ? 'active' : 'text-white/85'}`} onClick={() => onSelect(i)}>{l}</li>
          ))}
        </ul>
      </motion.div>
    </div>
  );
}
