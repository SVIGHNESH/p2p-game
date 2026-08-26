import { useEffect, useState } from 'react';
import { ACTIONS, keyLabel, loadBindings, saveBindings, type Action, type Bindings } from '../input/bindings.js';

/** Controls remapping: click a key cell, press the new key. Saved to localStorage. */
export function Settings({ back }: { back: () => void }) {
  const [b, setB] = useState<[Bindings, Bindings]>(loadBindings);
  const [listening, setListening] = useState<{ p: 0 | 1; a: Action } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      if (listening) {
        if (e.code !== 'Escape') {
          const next: [Bindings, Bindings] = [{ ...b[0] }, { ...b[1] }];
          next[listening.p][listening.a] = e.code;
          setB(next);
          saveBindings(next);
        }
        setListening(null);
      } else if (e.code === 'Escape') back();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [listening, b, back]);

  return (
    <div className="title-bg relative h-full w-full px-[8vw] py-[6vh]">
      <div className="scanlines absolute inset-0 opacity-70" />
      <div className="relative z-10">
        <div className="display text-8xl leading-none">Controls</div>
        <div className="mt-2 text-xs uppercase tracking-[0.3em] text-mist">{listening ? `Press a key for P${listening.p + 1} ${listening.a}` : 'Click a key to rebind · Esc to go back'}</div>
        <div className="mt-10 grid grid-cols-2 gap-16">
          {([0, 1] as const).map((p) => (
            <div key={p}>
              <div className={`display text-3xl ${p === 0 ? 'text-p1' : 'text-p2'}`}>Player {p + 1}</div>
              <table className="mt-3 w-full text-sm">
                <tbody>
                  {ACTIONS.map((a) => (
                    <tr key={a} className="border-t border-white/10">
                      <td className="py-2 uppercase tracking-widest text-mist">{a}</td>
                      <td className="py-2 text-right">
                        <button onClick={() => setListening({ p, a })} className={`cursor-pointer ${listening?.p === p && listening.a === a ? 'animate-pulse' : ''}`}>
                          <kbd className={listening?.p === p && listening.a === a ? 'border-gold text-gold' : ''}>{keyLabel(b[p][a])}</kbd>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
