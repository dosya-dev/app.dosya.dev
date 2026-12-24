import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Audit B1, H3, H4, M8 (2026-12-04): folders and files on the Files page
// could only be opened and selected with a pointer. Every row and card now
// has an open control with one roving Tab stop for the whole listing.

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
vi.mock('@/lib/toast', () => ({
  toast: { info: () => {}, error: () => {}, success: () => {} },
}));

const { default: FilesPage } = await import('./files');
const { useWorkspace } = await import('@/stores/workspace');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  useWorkspace.setState({ activeId: 'ws_1' });
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  apiMock.mockReset();
  localStorage.clear();
  document.body.innerHTML = '';
});

const folder = (id: string, name: string) => ({
  id, name, created_at: 1_700_000_000, updated_at: 1_700_000_000,
  file_count: 1, lock_mode: 'none', is_hidden: 0, hidden_mode: 'none', is_synced: 0,
  total_size_bytes: 10, content_updated_at: 1_700_000_000, region: null,
  uploader_name: null, share_count: 0, comment_count: 0, origin: null, created_by: 'u_me',
});
const file = (id: string, name: string) => ({
  id, name, size_bytes: 12, mime_type: 'text/plain', extension: '.txt',
  region: 'ap-southeast-2', created_at: 1_700_000_000, updated_at: 1_700_000_000, current_version: 1,
  lock_mode: 'none', is_hidden: 0, hidden_mode: 'none', uploaded_by: 'u_me', uploader_name: 'Me',
  share_count: 0, comment_count: 0, is_synced: 0, origin: 'web',
});

const ROOT_LISTING = {
  ok: true,
  folders: [folder('fld_a', 'Projects'), folder('fld_b', 'Receipts')],
  files: [file('file_1', 'notes.txt'), file('file_2', 'todo.txt')],
  breadcrumbs: [],
  pagination: { page: 1, per_page: 100, total_files: 2, total_pages: 1 },
};
const INSIDE_LISTING = {
  ok: true, folders: [], files: [file('file_9', 'plan.txt')],
  breadcrumbs: [{ id: 'fld_a', name: 'Projects' }],
  pagination: { page: 1, per_page: 100, total_files: 1, total_pages: 1 },
};

async function render(view: 'grid' | 'list') {
  localStorage.setItem('dosya_files_view', view);
  apiMock.mockImplementation((path: unknown) => {
    if (typeof path === 'string' && path.startsWith('/api/cloud/imports')) return Promise.resolve({ ok: true, jobs: [] });
    if (typeof path === 'string' && path.startsWith('/api/me/permissions')) {
      return Promise.resolve({
        ok: true, user_id: 'u_me', role_id: 'owner', role_name: 'Owner', is_builtin: true,
        root_folder_id: null, root_folder_name: null,
        permissions: { rename_files: true, rename_folders: true, delete_any_file: true, delete_own_files: true, upload_files: true, download_files: true, create_share_links: true },
      });
    }
    if (typeof path === 'string' && path.includes('folder_id=fld_a')) return Promise.resolve(INSIDE_LISTING);
    if (typeof path === 'string' && path.startsWith('/api/files')) return Promise.resolve(ROOT_LISTING);
    return Promise.resolve({ ok: true });
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/files']}><FilesPage /></MemoryRouter>
      </QueryClientProvider>,
    );
    await Promise.resolve();
    await Promise.resolve();
  });
  await settle();
}

async function settle() {
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

const opens = () => [...container!.querySelectorAll<HTMLElement>('[data-nav-key]')];
const open = (name: string) => opens().find((el) => el.getAttribute('aria-label') === name)!;
async function press(key: string, init: KeyboardEventInit = {}) {
  await act(async () => {
    (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
  });
  await settle();
}
const checkbox = (name: string) => container!.querySelector<HTMLElement>(`[aria-label="Select ${name}"]`)!;
const checked = (name: string) => checkbox(name).getAttribute('aria-checked') === 'true' || checkbox(name).hasAttribute('data-checked');

describe.each(['grid', 'list'] as const)('Files %s keyboard', (view) => {
  it('has one open control per item and a single Tab stop, named by the item', async () => {
    await render(view);
    expect(opens().map((el) => el.getAttribute('aria-label'))).toEqual(['Projects', 'Receipts', 'notes.txt', 'todo.txt']);
    expect(opens().filter((el) => el.tabIndex === 0)).toHaveLength(1);
    expect(open('Projects').tabIndex).toBe(0);
  });

  it('moves with the arrows, Home and End, and the Tab stop follows focus', async () => {
    await render(view);
    open('Projects').focus();
    await press(view === 'list' ? 'ArrowDown' : 'ArrowRight');
    expect(document.activeElement).toBe(open('Receipts'));
    expect(open('Receipts').tabIndex).toBe(0);
    expect(open('Projects').tabIndex).toBe(-1);
    await press('End');
    expect(document.activeElement).toBe(open('todo.txt'));
    await press('Home');
    expect(document.activeElement).toBe(open('Projects'));
  });

  it('Space selects, Shift+arrow extends the selection', async () => {
    await render(view);
    open('Projects').focus();
    await press(' ');
    expect(checked('Projects')).toBe(true);
    await press(view === 'list' ? 'ArrowDown' : 'ArrowRight', { shiftKey: true });
    expect(checked('Projects')).toBe(true);
    expect(checked('Receipts')).toBe(true);
    expect(checked('notes.txt')).toBe(false);
  });

  it('Enter opens a folder and focus lands on its first item', async () => {
    await render(view);
    open('Projects').focus();
    await press('Enter');
    await settle();
    expect(apiMock.mock.calls.some(([p]) => typeof p === 'string' && p.includes('folder_id=fld_a'))).toBe(true);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('plan.txt');
  });

  it('Shift+F10 opens the item menu, anchored to the item, focus on its first entry', async () => {
    await render(view);
    open('notes.txt').focus();
    await press('F10', { shiftKey: true });
    const menu = document.querySelector<HTMLElement>('[role="menu"]');
    expect(menu).not.toBeNull();
    expect(menu!.getAttribute('aria-label')).toBe('Actions for notes.txt');
    expect(menu!.contains(document.activeElement)).toBe(true);
    await press('Escape');
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(open('notes.txt'));
  });

  it('F2 renames and Delete deletes the focused item', async () => {
    await render(view);
    open('Receipts').focus();
    await press('F2');
    const rename = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(rename).not.toBeNull();
    expect((rename!.querySelector('input') as HTMLInputElement).value).toBe('Receipts');
  });

  it('Delete on the focused item asks to delete it', async () => {
    await render(view);
    open('todo.txt').focus();
    await press('Delete');
    const dlg = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dlg?.textContent).toContain('todo.txt');
  });

  it('names every checkbox and every more-menu trigger, with no button inside a button', async () => {
    await render(view);
    for (const n of ['Projects', 'Receipts', 'notes.txt', 'todo.txt']) {
      expect(checkbox(n), n).not.toBeNull();
      const trigger = container!.querySelector(`button[aria-label="Actions for ${n}"]`);
      expect(trigger, n).not.toBeNull();
      expect(trigger!.querySelector('button')).toBeNull();
      expect(trigger!.getAttribute('aria-haspopup')).toBe('menu');
      // The item's open control is its one Tab stop; these are reached through it.
      expect((trigger as HTMLElement).tabIndex, n).toBe(-1);
      expect(checkbox(n).tabIndex, n).toBe(-1);
    }
    expect(container!.querySelector('button button')).toBeNull();
  });
});

describe('Files list as a table', () => {
  it('exposes rows, cells and the sorted column', async () => {
    await render('list');
    const table = container!.querySelector('[role="table"]')!;
    expect(table).not.toBeNull();
    const rows = table.querySelectorAll(':scope > [role="row"]');
    expect(rows).toHaveLength(5);
    expect(table.getAttribute('aria-rowcount')).toBe('5');
    expect(rows[1].getAttribute('aria-rowindex')).toBe('2');
    const headers = [...rows[0].querySelectorAll('[role="columnheader"]')];
    expect(headers.filter((h) => h.hasAttribute('aria-sort'))).toHaveLength(1);
    for (const r of [...rows].slice(1)) {
      expect([...r.children].every((c) => c.getAttribute('role') === 'cell'), r.textContent ?? '').toBe(true);
    }
  });
});

describe('Files toolbar names', () => {
  it('names the Home crumb and the view toggle, which reports its state', async () => {
    await render('grid');
    expect(container!.querySelector('button[aria-label="Home"]')).not.toBeNull();
    expect(container!.querySelector('button[aria-label="Grid"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(container!.querySelector('button[aria-label="List"]')!.getAttribute('aria-pressed')).toBe('false');
  });
});

describe('keys pressed in the viewer or a dialog', () => {
  it('do not reach the list behind the viewer', async () => {
    await render('list');
    open('notes.txt').focus();
    await press('Enter');
    const viewer = document.querySelector<HTMLElement>('[data-viewer-root]')!;
    expect(viewer).not.toBeNull();
    const e = new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true });
    await act(async () => { viewer.dispatchEvent(e); });
    expect(e.defaultPrevented).toBe(false);
    expect(checked('notes.txt')).toBe(false);
    await act(async () => { viewer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true })); });
    await settle();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('do not reach it behind a dialog either, and do reach it with neither open', async () => {
    await render('list');
    open('notes.txt').focus();
    const dialog = document.body.appendChild(document.createElement('div'));
    dialog.setAttribute('role', 'dialog');
    const inside = dialog.appendChild(document.createElement('button'));
    inside.focus();
    await press('a', { ctrlKey: true });
    expect(checked('notes.txt')).toBe(false);
    dialog.remove();
    open('notes.txt').focus();
    await press('a', { ctrlKey: true });
    expect(checked('notes.txt')).toBe(true);
  });
});
