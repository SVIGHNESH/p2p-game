import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Title } from './Title.js';
import { Fight } from './Fight.js';
import { Results } from './Results.js';
import { Settings } from './Settings.js';
import type { CharacterId } from '../match.js';

export type Screen =
  | { name: 'title' }
  | { name: 'fight'; p1: CharacterId; p2: CharacterId; seed: number; training: boolean }
  | { name: 'results'; winner: number; p1: CharacterId; p2: CharacterId; seed: number; training: boolean }
  | { name: 'settings' };

export function App() {
  const [screen, setScreen] = useState<Screen>({ name: 'title' });
  return (
    <div className="atmosphere relative h-full w-full">
      <AnimatePresence mode="wait">
        <motion.div
          key={screen.name}
          className="absolute inset-0"
          initial={{ opacity: 0, scale: 1.02 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.98 }}
          transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}
        >
          {screen.name === 'title' && <Title go={setScreen} />}
          {screen.name === 'settings' && <Settings back={() => setScreen({ name: 'title' })} />}
          {screen.name === 'fight' && (
            <Fight
              p1={screen.p1} p2={screen.p2} seed={screen.seed} training={screen.training}
              onEnd={(winner) => setScreen({ name: 'results', winner, p1: screen.p1, p2: screen.p2, seed: screen.seed, training: screen.training })}
              onQuit={() => setScreen({ name: 'title' })}
            />
          )}
          {screen.name === 'results' && (
            <Results
              winner={screen.winner} p1={screen.p1} p2={screen.p2}
              rematch={() => setScreen({ name: 'fight', p1: screen.p1, p2: screen.p2, seed: (Math.random() * 0xffffffff) >>> 0, training: screen.training })}
              back={() => setScreen({ name: 'title' })}
            />
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
