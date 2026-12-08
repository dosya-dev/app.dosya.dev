import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

/**
 * Keyboard support for a hand-styled tab list (the WAI-ARIA tabs pattern),
 * for the small view switchers whose look is a segmented pill or an
 * underline row and that would need a wrapper element under base-ui Tabs.
 *
 * Put it on each role="tab" element (inside a role="tablist") with
 * `tabIndex={selected ? 0 : -1}`: the list is one Tab stop, Left/Right (Up/Down
 * for a vertical list) move along it in reading order and wrap, Home/End jump.
 * The tab that receives focus is activated (these views are cheap to show).
 */
export function onTabListKeyDown(e: ReactKeyboardEvent<HTMLElement>): void {
  const list = e.currentTarget.closest<HTMLElement>('[role=tablist]');
  if (!list) return;
  const vertical = list.getAttribute('aria-orientation') === 'vertical';
  const tabs = Array.from(list.querySelectorAll<HTMLElement>('[role=tab]')).filter(
    (t) => t.getAttribute('aria-disabled') !== 'true' && !(t as HTMLButtonElement).disabled,
  );
  if (tabs.length === 0) return;
  const at = tabs.indexOf(document.activeElement as HTMLElement);
  const rtl = getComputedStyle(list).direction === 'rtl' || list.closest('[dir]')?.getAttribute('dir') === 'rtl';
  const prevKey = vertical ? 'ArrowUp' : rtl ? 'ArrowRight' : 'ArrowLeft';
  const nextKey = vertical ? 'ArrowDown' : rtl ? 'ArrowLeft' : 'ArrowRight';
  let next = -1;
  if (e.key === nextKey) next = at < 0 ? 0 : (at + 1) % tabs.length;
  else if (e.key === prevKey) next = at < 0 ? tabs.length - 1 : (at - 1 + tabs.length) % tabs.length;
  else if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = tabs.length - 1;
  if (next < 0) return;
  e.preventDefault();
  tabs[next].focus();
  tabs[next].click();
}
