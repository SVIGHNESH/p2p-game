import { useEffect, useState } from 'react';

/** Keyboard/gamepad-first vertical menu: W/S or arrows move, Enter/Space/J/U confirm, Esc back. */
export function useMenu(count: number, onSelect: (i: number) => void, onBack?: () => void) {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (['KeyW', 'ArrowUp'].includes(e.code)) setIndex((i) => (i + count - 1) % count);
      else if (['KeyS', 'ArrowDown'].includes(e.code)) setIndex((i) => (i + 1) % count);
      else if (['Enter', 'Space', 'KeyU', 'KeyJ', 'Numpad4'].includes(e.code)) onSelect(index);
      else if (e.code === 'Escape' && onBack) onBack();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    // Gamepad polling for menus (edge-triggered).
    let prev = 0;
    const id = setInterval(() => {
      const pad = navigator.getGamepads?.()[0];
      if (!pad) return;
      const up = pad.buttons[12]?.pressed || (pad.axes[1] ?? 0) < -0.5;
      const down = pad.buttons[13]?.pressed || (pad.axes[1] ?? 0) > 0.5;
      const ok = pad.buttons[0]?.pressed || pad.buttons[2]?.pressed;
      const back = pad.buttons[1]?.pressed;
      const now = (up ? 1 : 0) | (down ? 2 : 0) | (ok ? 4 : 0) | (back ? 8 : 0);
      const pressed = now & ~prev;
      prev = now;
      if (pressed & 1) setIndex((i) => (i + count - 1) % count);
      if (pressed & 2) setIndex((i) => (i + 1) % count);
      if (pressed & 4) onSelect(index);
      if (pressed & 8 && onBack) onBack();
    }, 50);
    return () => {
      window.removeEventListener('keydown', onKey);
      clearInterval(id);
    };
  }, [count, index, onSelect, onBack]);
  return [index, setIndex] as const;
}
