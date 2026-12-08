import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { attachDialog, inertOutside, useDialog } from './use-dialog';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  document.body.innerHTML = '';
});

function el(html: string): HTMLElement {
  const d = document.createElement('div');
  d.innerHTML = html;
  document.body.appendChild(d);
  return d;
}

describe('attachDialog', () => {
  it('focuses the first control, names the panel by its heading and returns focus', () => {
    const page = el('<button id="opener">open</button>');
    const opener = page.querySelector<HTMLElement>('#opener')!;
    opener.focus();
    const panel = el('<h2>Rename</h2><input id="f"><button>OK</button>');
    const detach = attachDialog(panel);
    expect(document.activeElement?.id).toBe('f');
    expect(document.getElementById(panel.getAttribute('aria-labelledby')!)?.textContent).toBe('Rename');
    expect(page.hasAttribute('inert')).toBe(true);
    detach();
    expect(page.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it('can focus the panel itself', () => {
    const panel = el('<button>a</button>');
    panel.tabIndex = -1;
    const detach = attachDialog(panel, 'panel');
    expect(document.activeElement).toBe(panel);
    detach();
  });
});

describe('inertOutside', () => {
  it('leaves the toast stack and live regions alone', () => {
    const toasts = document.createElement('div');
    toasts.id = 'toast-root';
    document.body.appendChild(toasts);
    const live = el('<p aria-live="polite"></p>');
    const other = el('<p>page</p>');
    const panel = el('');
    const undo = inertOutside(panel);
    expect(toasts.hasAttribute('inert')).toBe(false);
    expect(live.hasAttribute('inert')).toBe(false);
    expect(other.hasAttribute('inert')).toBe(true);
    undo();
    expect(other.hasAttribute('inert')).toBe(false);
  });

  it('counts nested dialogs and never undoes inert it did not set', () => {
    const already = el('<p>collapsed</p>');
    already.setAttribute('inert', '');
    const page = el('<p>page</p>');
    const outer = el('');
    const undoOuter = inertOutside(outer);
    const inner = el('');
    const undoInner = inertOutside(inner);
    expect(outer.hasAttribute('inert')).toBe(true);
    undoInner();
    expect(page.hasAttribute('inert')).toBe(true);
    expect(outer.hasAttribute('inert')).toBe(false);
    undoOuter();
    expect(page.hasAttribute('inert')).toBe(false);
    expect(already.hasAttribute('inert')).toBe(true);
  });
});

describe('useDialog', () => {
  function Harness({ onClose, enabled = true }: { onClose: () => void; enabled?: boolean }) {
    const [open, setOpen] = useState(true);
    const dialog = useDialog(() => { onClose(); setOpen(false); }, { enabled });
    return createElement('div', null,
      createElement('button', { id: 'opener', onClick: () => setOpen(true) }, 'open'),
      open && createElement('div', { ...dialog, id: 'panel', 'aria-label': 'Panel' },
        createElement('button', { id: 'a' }, 'a'),
        createElement('button', { id: 'b' }, 'b'),
      ),
    );
  }

  function mount(node: ReturnType<typeof createElement>) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(node));
    return host;
  }

  it('wraps Tab, closes on Escape and returns focus to the opener', () => {
    const onClose = vi.fn();
    const before = document.createElement('button');
    document.body.appendChild(before);
    before.focus();
    const host = mount(createElement(Harness, { onClose }));
    const panel = host.querySelector<HTMLElement>('#panel')!;
    expect(panel.getAttribute('role')).toBe('dialog');
    expect(document.activeElement?.id).toBe('a');
    const b = host.querySelector<HTMLElement>('#b')!;
    b.focus();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    act(() => { b.dispatchEvent(tab); });
    expect(document.activeElement?.id).toBe('a');
    const shiftTab = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
    act(() => { document.activeElement!.dispatchEvent(shiftTab); });
    expect(document.activeElement?.id).toBe('b');
    act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(host.querySelector('#panel')).toBeNull();
    expect(document.activeElement).toBe(before);
  });

  it('is plain content when disabled', () => {
    const host = mount(createElement(Harness, { onClose: () => {}, enabled: false }));
    const panel = host.querySelector<HTMLElement>('#panel')!;
    expect(panel.getAttribute('role')).toBeNull();
    expect(panel.hasAttribute('aria-modal')).toBe(false);
  });
});
