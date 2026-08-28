import { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import type { Screen } from './App.js';
import { useMenu } from './useMenu.js';
import { pickReplayFile, replayCharacters } from '../replay.js';
import { loadStage, saveStage, loadCpuDifficulty, saveCpuDifficulty, nextCpuDifficulty, loadArcadeBest } from '../prefs.js';
import { ARCADE_BOUTS } from './arcade.js';
import { STAGE_COUNT, STAGES } from '../render/stages.js';
import { playUi } from '../audio/ui.js';

/** Index of the Versus CPU entry; A/D cycle its difficulty while it is selected. */
const CPU_ITEM = 1;
/** Index of the Arcade entry; it shows the best run so far. */
const ARCADE_ITEM = 2;

const ITEMS = [
  { label: 'Local Versus', hint: 'Pick fighters, two players on one keyboard or two pads' },
  { label: 'Versus CPU', hint: 'One player against the AI - A/D changes the difficulty' },
  { label: 'Arcade', hint: 'A three-fight ladder against the CPU, ending in a mirror match' },
  { label: 'Training', hint: 'Hitboxes on, infinite time, Tab sets the dummy' },
  { label: 'Play Online', hint: 'Create a room and share the link' },
  { label: 'Watch Replay', hint: 'Open a downloaded replay file' },
  { label: 'Settings', hint: 'Controls and display' },
];

export function Title({ go }: { go: (s: Screen) => void }) {
  const [replayError, setReplayError] = useState<string | null>(null);
  const [stage, setStage] = useState(() => loadStage(localStorage, STAGE_COUNT));
  const [cpu, setCpu] = useState(() => loadCpuDifficulty());
  const arcadeBest = loadArcadeBest();
  const cycleStage = () => { playUi('toggle'); setStage((s) => saveStage((s + 1) % STAGE_COUNT)); };
  const cycleCpu = useCallback(() => { playUi('toggle'); setCpu((d) => saveCpuDifficulty(nextCpuDifficulty(d))); }, []);
  const onSelect = useCallback((i: number) => {
    if (i === 0) go({ name: 'select', training: false });
    else if (i === 1) go({ name: 'select', cpu: loadCpuDifficulty(), training: false });
    else if (i === 2) go({ name: 'select', training: false, arcade: true });
    else if (i === 3) go({ name: 'select', training: true });
    else if (i === 4) go({ name: 'lobby' });
    else if (i === 5) {
      setReplayError(null);
      pickReplayFile().then((r) => {
        if (!r) return;
        const [p1, p2] = replayCharacters(r);
        go({ name: 'replay', replay: r, p1, p2 });
      }, (e: unknown) => setReplayError(`Could not load replay: ${e instanceof Error ? e.message : String(e)}`));
    }
    else if (i === 6) go({ name: 'settings' });
  }, [go]);
  const [index] = useMenu(ITEMS.length, onSelect);
  // Left/right on the Versus CPU row cycles easy -> normal -> hard without leaving the menu.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (index !== CPU_ITEM || !['KeyA', 'KeyD', 'ArrowLeft', 'ArrowRight'].includes(e.code)) return;
      e.preventDefault();
      cycleCpu();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, cycleCpu]);

  return (
    <div className="title-bg relative h-full w-full overflow-hidden">
      <div className="scanlines absolute inset-0 opacity-70" />
      {/* Diagonal split: red left, blue right, meeting off-centre. */}
      <motion.div className="absolute -left-40 top-0 h-full w-[58%] bg-p1/10" style={{ clipPath: 'polygon(0 0, 100% 0, 78% 100%, 0 100%)' }} initial={{ x: -200 }} animate={{ x: 0 }} transition={{ duration: 0.7, ease: [0.2, 0.8, 0.2, 1] }} />
      <motion.div className="absolute -right-40 top-0 h-full w-[58%] bg-p2/10" style={{ clipPath: 'polygon(22% 0, 100% 0, 100% 100%, 0 100%)' }} initial={{ x: 200 }} animate={{ x: 0 }} transition={{ duration: 0.7, ease: [0.2, 0.8, 0.2, 1] }} />

      <div className="relative z-10 flex h-full flex-col justify-between px-[8vw] py-[6vh]">
        <motion.div initial={{ y: -30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.15, duration: 0.5 }}>
          <div className="display text-[clamp(96px,16vw,220px)] leading-[0.85] text-white">
            GAME<span className="text-gold">P2P</span>
          </div>
          <div className="mt-3 text-sm uppercase tracking-[0.35em] text-mist">Rollback fighting - two players - no install</div>
        </motion.div>

        <div className="flex items-end justify-between gap-12">
          <ul className="display space-y-2 text-[44px] leading-none">
            {ITEMS.map((it, i) => (
              <motion.li key={it.label} className={`menu-item cursor-pointer ${i === index ? 'active' : 'text-white/85'}`}
                initial={{ x: -40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={{ delay: 0.3 + i * 0.07 }}
                onClick={() => { playUi('confirm'); onSelect(i); }}>
                {it.label}
                {i === ARCADE_ITEM && arcadeBest > 0 && (
                  <span data-testid="arcade-best" data-best={arcadeBest} className="ml-3 align-middle font-ui text-sm uppercase tracking-widest text-gold">[{arcadeBest} / {ARCADE_BOUTS}]</span>
                )}
                {i === CPU_ITEM && (
                  <button data-testid="cpu-difficulty" data-difficulty={cpu} className="ml-3 align-middle font-ui text-sm uppercase tracking-widest text-gold"
                    onClick={(e) => { e.stopPropagation(); cycleCpu(); }}>[{cpu}]</button>
                )}
                {i === index && <div className="font-ui text-xs tracking-widest text-mist uppercase">{it.hint}</div>}
              </motion.li>
            ))}
          </ul>

          <motion.div className="flex gap-4" initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.5 }}>
            <StageCard index={stage} onClick={cycleStage} />
          </motion.div>
        </div>

        <div className="flex justify-between text-xs uppercase tracking-widest text-mist">
          {replayError && <span data-testid="replay-error" className="absolute bottom-[12vh] left-[8vw] text-p1">{replayError}</span>}
          <span><kbd>W</kbd> <kbd>S</kbd> navigate · <kbd>Enter</kbd> confirm · click the stage to change it</span>
          <span>P1 WASD + UIJK · P2 Arrows + Numpad 4/5/1/2</span>
        </div>
      </div>
    </div>
  );
}

/** Stage picker: a miniature of the stage's sky and horizon, cycled on click. */
function StageCard({ index, onClick }: { index: number; onClick: () => void }) {
  const st = STAGES[index]!;
  const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
  return (
    <button onClick={onClick} data-testid="stage-pick" data-stage={st.id} aria-label={`Stage: ${st.name}`}
      className="group relative h-44 w-36 overflow-hidden border-2 border-gold/60 bg-ink-2/80 text-left transition-transform hover:-translate-y-1">
      <div className="absolute inset-0" style={{ background: `linear-gradient(${hex(st.skyTop)}, ${hex(st.skyBottom)} 58%, ${hex(st.floor)} 58%)` }} />
      <div className="absolute inset-x-0 h-px" style={{ top: '58%', background: hex(st.horizon), boxShadow: `0 0 12px ${hex(st.horizon)}` }} />
      <div className="absolute left-3 top-3 display text-sm text-gold">STAGE</div>
      <div className="absolute inset-x-3 bottom-3">
        <div className="display text-xl uppercase leading-none text-white">{st.name}</div>
        <div className="text-[10px] uppercase tracking-widest text-mist">{index + 1} / {STAGE_COUNT}</div>
      </div>
    </button>
  );
}
