import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@/api/client';
import type { PurgeResponse } from '@/lib/folder-purge';
import { MinuteLimit, tooMany } from '@/lib/request-limit.test-helper';

// The bulk actions of the Files page against a server that lets 300 requests a
// minute through, as the API does. A request it refuses for that has done
// nothing, so the page waits and sends it again. It used to count each of them
// as a failed item and leave the end of a large trash behind.

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
const toasts: { kind: string; title: string; body?: string }[] = [];
vi.mock('@/lib/toast', () => ({
  toast: {
    info: (title: string, body?: string) => { toasts.push({ kind: 'info', title, body }); },
    error: (title: string, body?: string) => { toasts.push({ kind: 'error', title, body }); },
    success: (title: string, body?: string) => { toasts.push({ kind: 'success', title, body }); },
  },
}));

const { default: FilesPage } = await import('./files');
const { useWorkspace } = await import('@/stores/workspace');
const { useSession } = await import('@/stores/session');

const FOLDER = {
  id: 'fld_1', name: 'Archive', created_at: 1_700_000_000, updated_at: 1_700_000_000,
  file_count: 900, lock_mode: 'none', is_hidden: 0, hidden_mode: 'none', is_synced: 0,
  total_size_bytes: 10, content_updated_at: 1_700_000_000, region: null,
  uploader_name: null, share_count: 0, comment_count: 0, origin: null, created_by: 'u_me',
};
const file = (id: string) => ({
  id, name: `${id}.txt`, size_bytes: 12, mime_type: 'text/plain', extension: '.txt',
  region: 'ap-southeast-2', created_at: 1_700_000_000, updated_at: 1_700_000_000, current_version: 1,
  lock_mode: 'none', is_hidden: 0, hidden_mode: 'none', uploaded_by: 'u_me', uploader_name: 'Me',
  share_count: 0, comment_count: 0, is_synced: 0, origin: 'web',
});

/** The server: the files it holds, its limit, and every change it was asked for and took. */
let files: string[];
let hasFolder: boolean;
let limit: MinuteLimit;
let asked: string[];
let taken: string[];
/** What a folder answers, pass by pass. */
let passes: PurgeResponse[];
/** Refusals for the coming requests to one address; `null` lets one through. */
let refusals: Record<string, (Error | null)[]>;

async function change(method: string, path: string, init?: RequestInit): Promise<unknown> {
  await new Promise((r) => setTimeout(r, 100));
  const request = `${method} ${path}`;
  asked.push(request);
  const refusal = refusals[request]?.shift();
  if (refusal) throw refusal;
  limit.take();
  taken.push(request);
  if (path.startsWith('/api/folders/')) return passes.shift() ?? { ok: true, complete: true, remaining: 0, files_affected: 0 };
  const named = path === '/api/files/batch-delete'
    ? (JSON.parse(String(init?.body)) as { file_ids: string[] }).file_ids
    : [path.split('/')[3].split('?')[0]];
  files = files.filter((id) => !named.includes(id));
  return { ok: true };
}

function read(path: string): unknown {
  if (path.startsWith('/api/cloud/imports')) return { ok: true, jobs: [] };
  if (path.startsWith('/api/favourites')) return { ok: true, files: [] };
  if (path.startsWith('/api/groups')) return { ok: true, groups: [] };
  if (path.startsWith('/api/me/permissions')) {
    return {
      ok: true, user_id: 'u_me', role_id: 'r', role_name: 'Role', is_builtin: false, root_folder_id: null, root_folder_name: null,
      permissions: { upload_files: true, rename_folders: true, delete_any_file: true },
    };
  }
  if (!path.startsWith('/api/files?')) return { ok: true };
  const q = new URL(path, 'https://x.test').searchParams;
  const trash = q.get('deleted') === '1' ? { deleted_at: 1_700_000_500 } : {};
  const per = Number(q.get('per_page'));
  return {
    ok: true, breadcrumbs: [],
    folders: hasFolder ? [{ ...FOLDER, ...trash, is_trash_root: 1 }] : [],
    // The view shows a few rows: what is under test is the run, not the drawing of hundreds of them.
    files: (per === 500 ? files : files.slice(0, 2)).map((id) => ({ ...file(id), ...trash })),
    pagination: { page: 1, per_page: per, total_files: files.length, total_pages: 1 },
  };
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  useWorkspace.setState({ activeId: 'ws_1' });
  useSession.setState({ workspaces: [{ id: 'ws_1', name: 'Acme Studio' }] as never });
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 0, 5, 12) });
  files = ['file_0', 'file_1'];
  hasFolder = true;
  limit = new MinuteLimit(300);
  asked = [];
  taken = [];
  passes = [];
  refusals = {};
  toasts.length = 0;
  apiMock.mockImplementation((path: unknown, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    return method === 'GET' ? Promise.resolve(read(String(path))) : change(method, String(path), init);
  });
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  apiMock.mockReset();
  localStorage.clear();
  document.body.innerHTML = '';
  vi.useRealTimers();
});

const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

async function open(url: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[url]}><FilesPage /></MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await pass(50);
}

const TRASH = '/files?filter=deleted';
const card = (text: string): HTMLElement => {
  const el = [...document.querySelectorAll<HTMLElement>('[data-slot="card"]')].find((c) => c.textContent?.includes(text));
  expect(el, `card "${text}"`).toBeTruthy();
  return el!;
};
const dialog = () => document.querySelector<HTMLElement>('[data-slot="dialog-content"]')!;
/** Clicks the button that reads exactly `label`. */
async function press(label: string, within: ParentNode = container!) {
  const el = [...within.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
  expect(el, `button "${label}"`).toBeTruthy();
  await act(async () => { el!.click(); });
}
/** Ctrl-click adds a row to the selection. */
async function select(...names: string[]) {
  for (const name of names) {
    await act(async () => { card(name).dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })); });
  }
}
const lastToast = () => toasts.at(-1);

/** Opens Empty trash, types the workspace's name and confirms. */
async function emptyTrash() {
  await press('Empty trash');
  await pass(50);
  const input = dialog().querySelector<HTMLInputElement>('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Acme Studio');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await press('Empty trash', dialog());
}

describe('FilesPage at the limit of requests in a minute', () => {
  it('empties a trash of 330 files, and has few requests refused on the way', async () => {
    files = Array.from({ length: 330 }, (_, i) => `file_${i}`);
    hasFolder = false;
    await open(TRASH);
    await emptyTrash();
    await pass(100_000);

    expect(files).toEqual([]);
    expect(taken).toHaveLength(330);
    expect(lastToast()).toEqual({ kind: 'success', title: 'Deleted', body: '330 items permanently deleted.' });
    expect(limit.refused).toBeLessThanOrEqual(18);
  });

  it('stops at once when the person presses Cancel during a rest, and leaves the rest in the trash', async () => {
    files = Array.from({ length: 330 }, (_, i) => `file_${i}`);
    hasFolder = false;
    await open(TRASH);
    await emptyTrash();
    await pass(12_000);
    expect(files).toHaveLength(30);
    expect(toasts).toEqual([]);

    const before = asked.length;
    await press('Cancel', dialog());
    await pass(0);
    expect(lastToast()).toEqual({ kind: 'info', title: 'Delete cancelled', body: '300 items already deleted, 30 left in the trash.' });
    await pass(120_000);
    expect(asked).toHaveLength(before);
    expect(files).toHaveLength(30);
  });

  it('starts the next action without a rest of the one before', async () => {
    files = Array.from({ length: 330 }, (_, i) => `file_${i}`);
    hasFolder = false;
    await open(TRASH);
    await emptyTrash();
    await pass(12_000);
    await press('Cancel', dialog());
    await pass(60_000);

    await emptyTrash();
    await pass(1_000);
    expect(files).toEqual([]);
    expect(lastToast()).toMatchObject({ kind: 'success', body: '30 items permanently deleted.' });
  });

  const PURGE = 'DELETE /api/folders/fld_1?if_trashed=1';

  it('a folder stopped during a rest is left in the trash, and what its passes removed is said', async () => {
    passes = [{ ok: true, permanent: true, complete: false, remaining: 900, files_affected: 400 }];
    refusals[PURGE] = [null, ...Array.from({ length: 50 }, () => tooMany())];
    await open(TRASH);
    await select('Archive');
    await press('Delete permanently');
    await press('Delete permanently', dialog());
    await pass(8_000);
    expect(asked).toEqual([PURGE, PURGE, PURGE]);

    await press('Cancel', dialog());
    await pass(0);
    expect(lastToast()).toMatchObject({ kind: 'info', title: 'Delete cancelled' });
    expect(lastToast()!.body).toContain('1 left in the trash');
    expect(lastToast()!.body).toContain('400 files had already been removed from "Archive"');
    await pass(60_000);
    expect(asked).toHaveLength(3);
  });

  it('a selected folder sends only the refused pass again, and then counts as deleted', async () => {
    passes = [
      { ok: true, permanent: true, complete: false, remaining: 120, files_affected: 300 },
      { ok: true, permanent: true, complete: true, remaining: 0, files_affected: 120 },
    ];
    refusals[PURGE] = [null, tooMany(), tooMany()];
    await open(TRASH);
    await select('Archive');
    await press('Delete permanently');
    await press('Delete permanently', dialog());
    await pass(12_000);

    expect(asked).toEqual([PURGE, PURGE, PURGE, PURGE]);
    expect(taken).toEqual([PURGE, PURGE]);
    expect(toasts).toEqual([{ kind: 'success', title: 'Deleted', body: '1 item permanently deleted.' }]);
  });

  it('a row purge sends only the refused pass again', async () => {
    passes = [
      { ok: true, permanent: true, complete: false, remaining: 120, files_affected: 300 },
      { ok: true, permanent: true, complete: true, remaining: 0, files_affected: 120 },
    ];
    refusals[PURGE] = [null, tooMany(), tooMany()];
    await open(TRASH);
    await act(async () => { card('Archive').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })); });
    await press('Delete permanently', [...document.querySelectorAll('div')].find((d) => d.className.includes('z-[9000]'))!);
    await press('Delete permanently', dialog());
    await pass(12_000);

    expect(taken).toEqual([PURGE, PURGE]);
    expect(toasts).toHaveLength(1);
    expect(lastToast()!.kind).toBe('success');
    expect(lastToast()!.body).toContain('420');
  });

  const PASS = 'DELETE /api/folders/fld_1?trash_only=1&bounded=1';

  it('a row delete of a folder sends only the refused pass again', async () => {
    passes = [
      { ok: true, complete: false, remaining: 10, files_affected: 500 },
      { ok: true, complete: true, remaining: 0, files_affected: 10 },
    ];
    refusals[PASS] = [null, tooMany(), tooMany()];
    await open('/files');
    await act(async () => { card('Archive').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })); });
    await press('Delete', [...document.querySelectorAll('div')].find((d) => d.className.includes('z-[9000]'))!);
    await press('Delete', dialog());
    await pass(12_000);

    expect(taken).toEqual([PASS, PASS]);
    expect(toasts).toEqual([{ kind: 'success', title: 'Deleted', body: 'Archive was deleted.' }]);
  });

  it('a delete of files and a folder waits in both of its loops', async () => {
    passes = [
      { ok: true, complete: false, remaining: 10, files_affected: 500 },
      { ok: true, complete: true, remaining: 0, files_affected: 10 },
    ];
    refusals['POST /api/files/batch-delete'] = [tooMany()];
    refusals[PASS] = [null, tooMany()];
    await open('/files');
    await select('file_0', 'file_1', 'Archive');
    await press('Delete');
    await press('Delete', dialog());
    await pass(12_000);

    expect(taken).toEqual(['POST /api/files/batch-delete', PASS, PASS]);
    expect(files).toEqual([]);
    expect(toasts).toEqual([{ kind: 'success', title: 'Deleted', body: '3 items deleted.' }]);
  });

  it('a restore of files and folders waits', async () => {
    refusals['PUT /api/files/file_0'] = [tooMany()];
    refusals['PUT /api/folders/fld_1'] = [tooMany(), tooMany()];
    await open(TRASH);
    await select('file_0', 'file_1', 'Archive');
    await press('Restore');
    await pass(20_000);

    expect([...taken].sort()).toEqual(['PUT /api/files/file_0', 'PUT /api/files/file_1', 'PUT /api/folders/fld_1']);
    expect(toasts).toHaveLength(1);
    expect(lastToast()).toMatchObject({ kind: 'success', title: 'Restored' });
  });

  /** Drags the selection onto the folder and confirms the move. */
  async function moveToArchive() {
    const data = new Map<string, string>();
    const dataTransfer = {
      dropEffect: 'none', effectAllowed: 'all',
      get types() { return [...data.keys()]; },
      setData: (type: string, value: string) => { data.set(type, value); },
      getData: (type: string) => data.get(type) ?? '',
      clearData: () => data.clear(),
      setDragImage: () => {},
    };
    for (const [name, type] of [['file_1', 'dragstart'], ['Archive', 'dragenter'], ['Archive', 'dragover'], ['Archive', 'drop']]) {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
      await act(async () => { card(name).dispatchEvent(event); });
    }
    await press('Move', dialog());
  }

  it('a move that only had to wait names no failure', async () => {
    refusals['PUT /api/files/file_0/move'] = [tooMany()];
    await open('/files');
    await select('file_0', 'file_1');
    await moveToArchive();
    await pass(10_000);

    expect([...taken].sort()).toEqual(['PUT /api/files/file_0/move', 'PUT /api/files/file_1/move']);
    expect(toasts).toEqual([{ kind: 'success', title: 'Moved', body: '2 items moved.' }]);
  });

  it('a move of files and a folder gives the reason of what failed, not the limit it waited at', async () => {
    refusals['PUT /api/files/file_0/move'] = [tooMany(), tooMany()];
    refusals['PUT /api/files/file_1/move'] = [new ApiError(400, '{"ok":false,"error":"File is already in this folder"}')];
    refusals['PUT /api/folders/fld_1/move'] = [tooMany(), tooMany()];
    await open('/files');
    await select('file_0', 'file_1', 'Archive');
    await press('Move');
    await pass(50);
    await press('Move', dialog());
    await pass(30_000);

    expect(taken).toEqual(['PUT /api/files/file_0/move', 'PUT /api/folders/fld_1/move']);
    expect(toasts).toEqual([{ kind: 'info', title: 'Move finished', body: '2 moved, 1 not moved. File is already in this folder' }]);
  });

  // The picker of the toolbar's Move stays open until the run is over, and a
  // run that waits takes minutes. A second one over the same selection is told
  // that the files are in this folder already, and calls that a failure.
  it('a second press of Move while the run waits starts no second run', async () => {
    const MOVE = (id: string) => `PUT /api/files/${id}/move`;
    refusals[MOVE('file_1')] = [tooMany()];
    await open('/files');
    await select('file_0', 'file_1');
    await press('Move');
    await pass(50);
    await press('Move', dialog());
    await pass(1_000);
    expect(taken).toEqual([MOVE('file_0')]);

    await press('Move', dialog());
    await pass(20_000);
    expect(asked).toEqual([MOVE('file_0'), MOVE('file_1'), MOVE('file_1')]);
    expect(toasts).toEqual([{ kind: 'success', title: 'Moved', body: '2 items moved.' }]);
    expect(dialog()).toBeNull();
  });

  it('a 429 that does not say when to come back fails at once, in the words of the server', async () => {
    refusals['PUT /api/files/file_0/move'] = [tooMany(null)];
    await open('/files');
    await select('file_0', 'file_1');
    await moveToArchive();
    await pass(500);

    expect(asked).toHaveLength(2);
    expect(lastToast()).toEqual({ kind: 'info', title: 'Move finished', body: '1 moved, 1 not moved. Too many requests' });
  });
});
