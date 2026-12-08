/**
 * One Tab stop for a grid of cards (roving tabindex), the keyboard model of
 * the Files listing in a small form for simpler grids (the vault). Each card
 * puts `data-roving-index={i}` on its one control and spreads `itemProps(i)`
 * onto it; the arrows move between cards (Left and Right follow the reading
 * direction, Up and Down go to the nearest card in the row above or below),
 * Home and End jump to the ends.
 */
import { useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';

/** The index a navigation key moves to from `index`, or null for a key that is not one. */
export function gridNavTarget(
  key: string,
  index: number,
  items: HTMLElement[],
  dir: 'ltr' | 'rtl',
): number | null {
  const last = items.length - 1;
  if (last < 0) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return last;
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const forward = (key === 'ArrowRight') !== (dir === 'rtl');
    return Math.max(0, Math.min(last, index + (forward ? 1 : -1)));
  }
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return null;
  const down = key === 'ArrowDown';
  const from = items[index];
  const here = from.getBoundingClientRect();
  if (here.width > 0 || here.height > 0) {
    const midY = here.top + here.height / 2;
    const midX = here.left + here.width / 2;
    let best: { i: number; dy: number; dx: number } | null = null;
    items.forEach((el, i) => {
      if (i === index) return;
      const r = el.getBoundingClientRect();
      if (down ? r.top <= midY : r.bottom >= midY) return;
      const dy = Math.abs(r.top - here.top);
      const dx = Math.abs(r.left + r.width / 2 - midX);
      if (!best || dy < best.dy - 1 || (Math.abs(dy - best.dy) <= 1 && dx < best.dx)) best = { i, dy, dx };
    });
    return best ? (best as { i: number }).i : index;
  }
  // No layout to measure (jsdom): step by the grid's column count.
  const grid = from.closest('[data-nav-grid]');
  const cols = grid ? Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length) : 1;
  return Math.max(0, Math.min(last, index + (down ? cols : -cols)));
}

export function useRovingGrid(count: number, dir: 'ltr' | 'rtl') {
  const containerRef = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const stop = Math.min(current, Math.max(0, count - 1));

  const items = () => Array.from(containerRef.current?.querySelectorAll<HTMLElement>('[data-roving-index]') ?? [])
    .sort((a, b) => Number(a.dataset.rovingIndex) - Number(b.dataset.rovingIndex));

  const onKeyDown = (e: ReactKeyboardEvent<HTMLElement>, index: number) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const list = items();
    const to = gridNavTarget(e.key, index, list, dir);
    if (to === null) return;
    e.preventDefault();
    setCurrent(to);
    list[to]?.focus();
  };

  const itemProps = (index: number) => ({
    'data-roving-index': index,
    tabIndex: index === stop ? 0 : -1,
    onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => onKeyDown(e, index),
    onFocus: () => setCurrent(index),
  });

  return { containerRef, itemProps };
}
