import { useEffect, useRef, useState } from 'react';
import { NAV, pollPads } from '../input/padNav.js';
import { playUi } from '../audio/ui.js';

/** Keyboard/gamepad-first vertical menu: W/S or arrows move, Enter/Space/J/U confirm, Esc back. */
export function useMenu(count: number, onSelect: (i: number) => void, onBack?: () => void) {
  const [index, setIndex] = useState(0);
  // Latest values live in a ref so the listeners (and the pad edge detector) survive re-renders.
  const latest = useRef({ index, onSelect, onBack });
  latest.current = { index, onSelect, onBack };
  useEffect(() => {
    const move = (d: number) => { playUi('move'); setIndex((i) => (i + count + d) % count); };
    const select = () => { playUi('confirm'); latest.current.onSelect(latest.current.index); };
    const back = () => { if (!latest.current.onBack) return; playUi('back'); latest.current.onBack(); };
    const onKey = (e: KeyboardEvent) => {
      if (['KeyW', 'ArrowUp'].includes(e.code)) move(-1);
      else if (['KeyS', 'ArrowDown'].includes(e.code)) move(1);
      else if (['Enter', 'Space', 'KeyU', 'KeyJ', 'Numpad4'].includes(e.code)) select();
      else if (e.code === 'Escape' && latest.current.onBack) back();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    // Gamepad: any pad can drive the menu (edge-triggered).
    const stop = pollPads((pads) => {
      const pressed = pads.reduce((a, b) => a | b, 0);
      if (pressed & NAV.up) move(-1);
      if (pressed & NAV.down) move(1);
      if (pressed & NAV.ok) select();
      if (pressed & NAV.back) back();
    });
    return () => {
      window.removeEventListener('keydown', onKey);
      stop();
    };
  }, [count]);
  return [index, setIndex] as const;
}
