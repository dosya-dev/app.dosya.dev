import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// "Empty trash" on the web Trash view. The view shows 100 rows at a time, so
// the button has to reach past what is on screen: it reads every page of the
// trash, shows the real count, and only then - with the workspace name typed -
// purges each item through the same per-item doors the row menu uses.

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
const { useSession } = await import('@/stores/session');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  useWorkspace.setState({ activeId: 'ws_1' });
  useSession.setState({ workspaces: [{ id: 'ws_1', name: 'Acme Studio' }] as never });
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

const trashedFolder = {
  id: 'fld_1', name: 'Archive', created_at: 1_700_000_000, updated_at: 1_700_000_000,
  file_count: 3, lock_mode: 'none', is_hidden: 0, hidden_mode: 'none', is_synced: 0,
  total_size_bytes: 10, content_updated_at: 1_700_000_000, region: null,
  uploader_name: null, share_count: 0, comment_count: 0, origin: null,
  deleted_at: 1_700_000_500, is_trash_root: 1, created_by: 'u_other',
};
const trashedFile = (i: number) => ({
  id: `file_${i}`, name: `notes-${i}.txt`, size_bytes: 12, mime_type: 'text/plain', extension: '.txt',
  region: 'ap-southeast-2', created_at: 1_700_000_000, updated_at: 1_700_000_000, current_version: 1,
  lock_mode: 'none', is_hidden: 0, hidden_mode: 'none', uploaded_by: 'u_other', uploader_name: 'Someone',
  share_count: 0, comment_count: 0, is_synced: 0, origin: 'web', deleted_at: 1_700_000_500,
});

/** More trashed files than the view's page of 100. Paging past a full
 *  counting page of 500 is covered in lib/empty-trash.test.ts; purging that
 *  many here would re-render the whole page hundreds of times. */
const TOTAL = 130;
const ALL = Array.from({ length: TOTAL }, (_, i) => trashedFile(i));
const calls: { path: string; method: string }[] = [];

async function render(permissions: Record<string, boolean>, initial = '/files?filter=deleted') {
  calls.length = 0;
  apiMock.mockImplementation((path: unknown, init?: { method?: string }) => {
    const p = String(path);
    const method = init?.method ?? 'GET';
    calls.push({ path: p, method });
    if (p.startsWith('/api/cloud/imports')) return Promise.resolve({ ok: true, jobs: [] });
    if (p.startsWith('/api/me/permissions')) {
      return Promise.resolve({
        ok: true, user_id: 'u_me', role_id: 'role_under_test', role_name: 'Role', is_builtin: false,
        root_folder_id: null, root_folder_name: null, permissions,
      });
    }
    if (method === 'DELETE') return Promise.resolve({ ok: true, permanent: true, complete: true, remaining: 0 });
    if (p.startsWith('/api/files?')) {
      const q = new URL(p, 'https://x.test').searchParams;
      const per = Number(q.get('per_page'));
      const page = Number(q.get('page'));
      return Promise.resolve({
        ok: true, folders: [trashedFolder], files: ALL.slice((page - 1) * per, page * per), breadcrumbs: [],
        pagination: { page, per_page: per, total_files: TOTAL, total_pages: Math.ceil(TOTAL / per) },
      });
    }
    return Promise.resolve({ ok: true });
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[initial]}><FilesPage /></MemoryRouter>
      </QueryClientProvider>,
    );
    await Promise.resolve();
    await Promise.resolve();
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const emptyButton = () => [...container!.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Empty trash');
const dialog = () => document.body.querySelector<HTMLElement>('[data-slot="dialog-content"]');
const dialogButton = (label: string) => [...dialog()!.querySelectorAll('button')].find((b) => b.textContent?.includes(label))!;
const deletes = () => calls.filter((c) => c.method === 'DELETE').map((c) => c.path);

describe('FilesPage: Empty trash', () => {
  it('is offered at the trash root to a role that may delete any file', async () => {
    await render({ delete_any_file: true });
    expect(emptyButton()).toBeTruthy();
  });

  it('is not offered to a role limited to its own files, or to one with no delete permission', async () => {
    await render({ delete_own_files: true });
    expect(emptyButton()).toBeUndefined();
    act(() => root!.unmount()); root = null; container!.remove();
    await render({});
    expect(emptyButton()).toBeUndefined();
  });

  it('is not offered outside the trash', async () => {
    await render({ delete_any_file: true }, '/files');
    expect(emptyButton()).toBeUndefined();
  });

  it('counts every page, waits for the workspace name, then purges everything', async () => {
    await render({ delete_any_file: true });
    await act(async () => { emptyButton()!.click(); });
    await settle();

    expect(dialog()!.textContent).toContain('Are you sure?');
    // 130 files + 1 folder, though the view itself only holds the first 100.
    expect(dialog()!.textContent).toContain('131 items will be removed from storage. This cannot be undone.');
    expect(deletes()).toEqual([]);

    const confirm = dialogButton('Empty trash');
    expect(confirm.disabled).toBe(true);

    const input = dialog()!.querySelector<HTMLInputElement>('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Acme Studio');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(dialogButton('Empty trash').disabled).toBe(false);

    await act(async () => { dialogButton('Empty trash').click(); });
    for (let i = 0; i < 40 && deletes().length < TOTAL + 1; i++) await settle();

    const sent = deletes();
    expect(sent).toHaveLength(TOTAL + 1);
    expect(new Set(sent).size).toBe(TOTAL + 1);
    expect(sent).toContain('/api/files/file_0?if_trashed=1');
    expect(sent).toContain(`/api/files/file_${TOTAL - 1}?if_trashed=1`);
    expect(sent).toContain('/api/folders/fld_1?if_trashed=1');
  }, 20_000);

  it('cancelling the dialog deletes nothing', async () => {
    await render({ delete_any_file: true });
    await act(async () => { emptyButton()!.click(); });
    await settle();
    await act(async () => { dialogButton('Cancel').click(); });
    await settle();
    expect(dialog()).toBeNull();
    expect(deletes()).toEqual([]);
  }, 20_000);
});
