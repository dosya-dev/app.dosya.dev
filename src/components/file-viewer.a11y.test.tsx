import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// Audit M4 (2026-12-04): the viewer's more-menu and its tab lists had no
// arrow keys; the filmstrip said which file is on screen only by a border.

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

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  vi.unstubAllGlobals();
});

const mk = (id: string, name: string) => ({
  id, name, size_bytes: 0, mime_type: 'application/json', extension: 'json', region: 'weur',
  created_at: 1, updated_at: 1, current_version: 1, lock_mode: 'none', is_hidden: 0, uploaded_by: 'u1',
  uploader_name: 'User', share_count: 0, comment_count: 0, is_synced: 0,
});
const A = mk('f1', 'a.json');
const B = mk('f2', 'b.json');

async function renderViewer(extra: Record<string, unknown> = {}) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(0), text: async () => '' }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const onNavigate = vi.fn();
  await act(async () => {
    root!.render(createElement(FileViewer, {
      file: A as never, files: [A, B] as never, workspaceId: 'w1',
      onClose: () => {}, onNavigate, onRefresh: () => {}, ...extra,
    }));
    await new Promise((r) => setTimeout(r, 0));
  });
  return { onNavigate };
}

function key(el: Element, k: string) {
  act(() => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });
}

describe('viewer more-menu', () => {
  it('opens from the keyboard onto its first item, moves with the arrows and Escape returns to the button', async () => {
    const onRename = vi.fn();
    await renderViewer({ actions: { onRename, onMove: vi.fn(), onDelete: vi.fn() } });
    const trigger = container!.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!;
    trigger.focus();
    // A keyboard click has detail 0.
    act(() => { trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 })); });
    const menu = container!.querySelector<HTMLElement>('[role="menu"]')!;
    expect(menu).not.toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const items = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items.every((i) => i.tabIndex === -1)).toBe(true);
    expect(document.activeElement).toBe(items[0]);
    key(document.activeElement!, 'ArrowDown');
    expect(document.activeElement).toBe(items[1]);
    key(document.activeElement!, 'End');
    expect(document.activeElement).toBe(items[items.length - 1]);
    key(document.activeElement!, 'Escape');
    expect(container!.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

describe('viewer inspector tabs', () => {
  it('are ARIA tabs with arrow keys that do not also change the file', async () => {
    const { onNavigate } = await renderViewer();
    const list = container!.querySelector<HTMLElement>('[role="tablist"][aria-label="Inspector sections"]')!;
    const tabs = [...list.querySelectorAll<HTMLElement>('[role="tab"]')];
    expect(tabs).toHaveLength(3);
    const panel = container!.querySelector<HTMLElement>('[role="tabpanel"]')!;
    expect(tabs.every((tab) => tab.getAttribute('aria-controls') === panel.id)).toBe(true);
    expect(panel.getAttribute('aria-labelledby')).toBe(tabs[0].id);
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);
    tabs[0].focus();
    key(tabs[0], 'ArrowRight');
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tabs[1]);
    expect(container!.querySelector('[role="tabpanel"]')!.getAttribute('aria-labelledby')).toBe(tabs[1].id);
    key(tabs[1], 'End');
    expect(tabs[2].getAttribute('aria-selected')).toBe('true');
    key(tabs[2], 'ArrowRight');
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(onNavigate).not.toHaveBeenCalled();
  });
});

describe('viewer filmstrip', () => {
  it('marks the file on screen with aria-current and names every thumbnail', async () => {
    await renderViewer();
    const a = container!.querySelector<HTMLElement>('button[aria-label="a.json"]')!;
    const b = container!.querySelector<HTMLElement>('button[aria-label="b.json"]')!;
    expect(a.getAttribute('aria-current')).toBe('true');
    expect(b.hasAttribute('aria-current')).toBe(false);
  });

  it('names the icon-only download link and close button', async () => {
    await renderViewer();
    expect(container!.querySelector('a[aria-label="Download"]')).not.toBeNull();
    expect(container!.querySelector('button[aria-label="Close"]')).not.toBeNull();
  });
});
