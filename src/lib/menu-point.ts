/**
 * Where a hand-placed menu (the right-click ContextMenu) opens, ported from
 * the desktop app's components/ui/Menu.tsx helpers.
 *
 * A pointer opens it at the cursor. The keyboard (the menu key, Shift+F10,
 * or Enter on a "more" button) opens it under the control instead of at the
 * window's top-left corner, where a keyboard event's 0,0 used to put it.
 */
import type { MouseEvent as ReactMouseEvent } from 'react';

export type MenuPoint = { x: number; y: number; keyboard: boolean };

/**
 * Was this click or context-menu event made from the keyboard? A keyboard
 * "click" (Enter/Space on a button) has detail 0, and a keyboard-raised
 * context menu has no real pointer position.
 */
export function openedByKeyboard(e: ReactMouseEvent | MouseEvent): boolean {
  if (e.type === 'click') return e.detail === 0;
  const native = ('nativeEvent' in e ? e.nativeEvent : e) as PointerEvent;
  return (e.clientX === 0 && e.clientY === 0) || native.pointerType === '';
}

/** The inline-start corner under `el`, as a menu anchor (its right edge in a right-to-left layout). */
export function pointUnder(el: Element, dir: 'ltr' | 'rtl'): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  return { x: dir === 'rtl' ? r.right : r.left, y: r.bottom };
}

/** The point a menu should open at for an event: the cursor for a pointer, under the control for the keyboard. */
export function menuPoint(e: ReactMouseEvent<Element>, dir: 'ltr' | 'rtl'): MenuPoint {
  const keyboard = openedByKeyboard(e);
  if (!keyboard) return { x: e.clientX, y: e.clientY, keyboard };
  return { ...pointUnder(e.currentTarget, dir), keyboard };
}

/** Shift+F10 or the menu key: the keys that ask for the focused item's context menu. */
export function isMenuKey(e: { key: string; shiftKey: boolean }): boolean {
  return (e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu';
}
