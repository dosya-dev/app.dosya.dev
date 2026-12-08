import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// Field report 2026-12-04: with the Share dialog open over the viewer,
// pressing I toggled the info panel behind it. The viewer's document-level
// shortcuts must stand down while a dialog or menu owns the keyboard.

const apiMock = vi.fn().mockRejectedValue(new Error('network disabled in test'));
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
vi.mock('@/components/comments/api', () => ({
  listComments: vi.fn().mockResolvedValue([]), postComment: vi.fn(), deleteComment: vi.fn(),
  editComment: vi.fn(), searchMentionable: vi.fn().mockResolvedValue([]),
}));

const { FileViewer } = await import('./file-viewer');
const { overlayOwnsKeyboard } = await import('@/lib/overlay-keyboard');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const extras: HTMLElement[] = [];
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  extras.splice(0).forEach((el) => el.remove());
  root = null;
  container = null;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const FILE = {
  id: 'f1', name: 'notes.json', size_bytes: 0, mime_type: 'application/json', extension: 'json', region: 'weur',
  created_at: 1, updated_at: 1, current_version: 1, lock_mode: 'none', is_hidden: 0, uploaded_by: 'u1',
  uploader_name: 'User', share_count: 0, comment_count: 0, is_synced: 0,
};

async function renderViewer(onClose: () => void) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(0), text: async () => '' }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(FileViewer, {
      file: FILE as never, files: [FILE] as never, workspaceId: 'w1',
      onClose, onNavigate: () => {}, onRefresh: () => {},
    }));
    await new Promise((r) => setTimeout(r, 0));
  });
}

function openDialog(): HTMLElement {
  // What Base UI's DialogContent renders: a portalled role="dialog" popup.
  const dlg = document.createElement('div');
  dlg.setAttribute('role', 'dialog');
  dlg.setAttribute('data-slot', 'dialog-content');
  dlg.innerHTML = '<h2 tabindex="-1">Share</h2>';
  document.body.appendChild(dlg);
  extras.push(dlg);
  return dlg;
}

describe('overlayOwnsKeyboard', () => {
  it('is false with nothing open', () => {
    expect(overlayOwnsKeyboard(document.body)).toBe(false);
  });

  it('is true for a key from inside a dialog or menu', () => {
    for (const role of ['dialog', 'alertdialog', 'menu']) {
      const el = document.createElement('div');
      el.setAttribute('role', role);
      const btn = document.createElement('button');
      el.appendChild(btn);
      document.body.appendChild(el);
      extras.push(el);
      expect(overlayOwnsKeyboard(btn)).toBe(true);
    }
  });

  it('is true while a dialog is open even if focus fell back to the body', () => {
    openDialog();
    expect(overlayOwnsKeyboard(document.body)).toBe(true);
  });
});

describe('FileViewer shortcuts behind a dialog', () => {
  it('Escape closes the viewer when nothing is open over it', async () => {
    const onClose = vi.fn();
    await renderViewer(onClose);
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await new Promise((r) => setTimeout(r, 300));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('I toggles the info panel when nothing is open over it', async () => {
    await renderViewer(() => {});
    const before = container!.innerHTML;
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', bubbles: true }));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(container!.innerHTML).not.toBe(before);
  });

  it('Escape and I from inside an open dialog leave the viewer alone', async () => {
    const onClose = vi.fn();
    await renderViewer(onClose);
    const title = openDialog().querySelector('h2')!;
    const before = container!.innerHTML;
    await act(async () => {
      title.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', bubbles: true }));
      title.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await new Promise((r) => setTimeout(r, 300));
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(container!.innerHTML).toBe(before);
  });
});

// Audit H1 (2026-12-04): the viewer is a modal dialog. Its root carries
// role="dialog", so overlayOwnsKeyboard must not count that one layer, or
// every shortcut would die the moment focus is inside the viewer.
describe('the viewer as a dialog', () => {
  it('is a named modal dialog that takes focus on open', async () => {
    await renderViewer(() => {});
    const root = container!.querySelector<HTMLElement>('[data-viewer-root]')!;
    expect(root.getAttribute('role')).toBe('dialog');
    expect(root.getAttribute('aria-modal')).toBe('true');
    expect(root.getAttribute('aria-label')).toBe('notes.json');
    expect(document.activeElement).toBe(root);
  });

  it('overlayOwnsKeyboard ignores the viewer root but not a menu inside it', async () => {
    await renderViewer(() => {});
    const root = container!.querySelector<HTMLElement>('[data-viewer-root]')!;
    const btn = root.querySelector('button')!;
    expect(overlayOwnsKeyboard(root)).toBe(false);
    expect(overlayOwnsKeyboard(btn)).toBe(false);
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    const item = document.createElement('button');
    menu.appendChild(item);
    root.appendChild(menu);
    expect(overlayOwnsKeyboard(item)).toBe(true);
    menu.remove();
  });

  it('I from a button inside the viewer still toggles the info panel', async () => {
    await renderViewer(() => {});
    const root = container!.querySelector<HTMLElement>('[data-viewer-root]')!;
    const btn = root.querySelector<HTMLButtonElement>('button[aria-label="Share"], button')!;
    const before = container!.innerHTML;
    await act(async () => {
      btn.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', bubbles: true }));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(container!.innerHTML).not.toBe(before);
  });

  it('a dialog opened on top of the viewer still takes the keyboard', async () => {
    const onClose = vi.fn();
    await renderViewer(onClose);
    const title = openDialog().querySelector('h2')!;
    await act(async () => {
      title.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await new Promise((r) => setTimeout(r, 300));
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('makes the page behind inert, and gives focus back to the opener on close', async () => {
    const page = document.createElement('div');
    const opener = document.createElement('button');
    opener.textContent = 'open';
    page.appendChild(opener);
    document.body.appendChild(page);
    extras.push(page);
    opener.focus();
    await renderViewer(() => {});
    expect(page.hasAttribute('inert')).toBe(true);
    act(() => root!.unmount());
    root = null;
    expect(page.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it('keeps Tab inside the viewer', async () => {
    await renderViewer(() => {});
    const rootEl = container!.querySelector<HTMLElement>('[data-viewer-root]')!;
    const buttons = Array.from(rootEl.querySelectorAll<HTMLButtonElement>('button:not([disabled])'));
    const last = buttons[buttons.length - 1];
    last.focus();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    act(() => { last.dispatchEvent(tab); });
    expect(tab.defaultPrevented).toBe(true);
    expect(rootEl.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(last);
  });
});
