import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ContextMenu, type ContextMenuPosition } from './context-menu';
import { menuPoint, openedByKeyboard, isMenuKey } from '@/lib/menu-point';

// Audit H2 (2026-12-04): the right-click menu had no menu semantics and no
// keyboard support. It now follows the desktop Menu.tsx.

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  document.body.innerHTML = '';
});

const onOpen = vi.fn();
const onRename = vi.fn();
const onDelete = vi.fn();
const ITEMS = [
  { label: 'Open', onClick: onOpen },
  { label: '', separator: true, onClick: () => {} },
  { label: 'Rename', onClick: onRename },
  { label: 'Disabled', onClick: () => {}, disabled: true },
  { label: 'Delete', onClick: onDelete, danger: true },
];

function Harness() {
  const [pos, setPos] = useState<ContextMenuPosition | null>(null);
  return createElement('div', null,
    createElement('button', {
      id: 'row',
      onKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => {
        if (isMenuKey(e)) { e.preventDefault(); setPos({ x: 10, y: 20, keyboard: true }); }
      },
      onContextMenu: (e: React.MouseEvent<HTMLButtonElement>) => { e.preventDefault(); setPos(menuPoint(e, 'ltr')); },
    }, 'report.pdf'),
    createElement(ContextMenu, { items: ITEMS, position: pos, onClose: () => setPos(null), label: 'Actions for report.pdf' }),
  );
}

function mount() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(Harness)));
  return host.querySelector<HTMLButtonElement>('#row')!;
}

const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
const key = (k: string, init: KeyboardEventInit = {}) => {
  act(() => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init })); });
};

describe('ContextMenu', () => {
  it('opens on Shift+F10 with menu semantics and focus on the first item', () => {
    const row = mount();
    row.focus();
    key('F10', { shiftKey: true });
    expect(menu()).not.toBeNull();
    expect(menu()!.getAttribute('aria-label')).toBe('Actions for report.pdf');
    const items = menu()!.querySelectorAll('[role="menuitem"]');
    expect(items).toHaveLength(4);
    for (const i of items) expect((i as HTMLElement).tabIndex).toBe(-1);
    expect(menu()!.querySelector('[role="separator"]')).not.toBeNull();
    expect(document.activeElement?.textContent).toBe('Open');
  });

  it('moves with the arrows, Home, End and typeahead, skipping disabled items', () => {
    const row = mount();
    row.focus();
    key('ContextMenu');
    key('ArrowDown');
    expect(document.activeElement?.textContent).toBe('Rename');
    key('ArrowDown');
    expect(document.activeElement?.textContent).toBe('Delete');
    key('ArrowDown');
    expect(document.activeElement?.textContent).toBe('Open');
    key('ArrowUp');
    expect(document.activeElement?.textContent).toBe('Delete');
    key('Home');
    expect(document.activeElement?.textContent).toBe('Open');
    key('End');
    expect(document.activeElement?.textContent).toBe('Delete');
    key('r');
    expect(document.activeElement?.textContent).toBe('Rename');
  });

  it('Enter runs the item, closes and gives focus back to the row', () => {
    const row = mount();
    row.focus();
    key('ContextMenu');
    key('ArrowDown');
    act(() => { (document.activeElement as HTMLElement).click(); });
    expect(onRename).toHaveBeenCalledTimes(1);
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(row);
  });

  it('Escape and Tab close it and return focus to the row', () => {
    const row = mount();
    row.focus();
    key('ContextMenu');
    key('Escape');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(row);
    key('ContextMenu');
    expect(menu()).not.toBeNull();
    key('Tab');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(row);
  });

  it('a pointer open focuses the menu itself and opens at the cursor', () => {
    const row = mount();
    act(() => { row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 50 })); });
    expect(document.activeElement).toBe(menu());
    expect(menu()!.style.left).toBe('40px');
    expect(menu()!.style.top).toBe('50px');
  });

  it('a keyboard-raised contextmenu event (no pointer position) anchors under the control', () => {
    const row = mount();
    row.getBoundingClientRect = () => ({ left: 100, right: 300, top: 60, bottom: 90, width: 200, height: 30, x: 100, y: 60, toJSON: () => ({}) });
    row.focus();
    act(() => { row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); });
    expect(menu()!.style.left).toBe('100px');
    expect(menu()!.style.top).toBe('90px');
    expect(document.activeElement?.textContent).toBe('Open');
  });
});

describe('menu-point', () => {
  it('reads a keyboard click by its zero detail', () => {
    expect(openedByKeyboard(new MouseEvent('click', { detail: 0 }))).toBe(true);
    expect(openedByKeyboard(new MouseEvent('click', { detail: 1 }))).toBe(false);
  });
});
