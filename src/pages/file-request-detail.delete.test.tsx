import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
const toasts: { kind: string; title: string; body?: string }[] = [];
vi.mock('@/lib/toast', () => ({
  toast: {
    info: (title: string, body?: string) => toasts.push({ kind: 'info', title, body }),
    error: (title: string, body?: string) => toasts.push({ kind: 'error', title, body }),
    success: (title: string, body?: string) => toasts.push({ kind: 'success', title, body }),
  },
}));

const { default: FileRequestDetailPage } = await import('./file-request-detail');
const { ApiError } = await import('@/api/client');

const REQUEST = {
  id: 'fr_1', workspace_id: 'ws_1', folder_id: null, folder_name: null, token: 't', url: 'https://x/t',
  title: 'Invoices', message: null, is_revoked: 0, is_password_protected: 0, expires_at: null,
  allowed_extensions: null, max_file_size_bytes: null, max_files: null, upload_count: 2,
  created_at: 1_700_000_000, created_by_name: 'Ada',
};
const upload = (id: string) => ({
  id: `up_${id}`, file_id: id, uploader_email: 'a@example.com', uploader_name: 'A',
  created_at: 1_700_000_000, file_name: `${id}.pdf`, size_bytes: 10, mime_type: 'application/pdf',
  extension: '.pdf', updated_at: 1_700_000_000, current_version: 1,
});

// The server: a DELETE moves a live file to the trash, and erases one that is
// already there unless the request says trash_only. A batch skips the files of
// other people without calling it an error.
let state: Record<string, 'live' | 'trashed' | 'erased'>;
let notMine: Set<string>;
let batchFails: unknown;
const server = async (path: string, init?: RequestInit) => {
  const url = new URL(path, 'https://api.test');
  if (url.pathname === '/api/files/batch-delete') {
    if (batchFails) throw batchFails;
    const ids = (JSON.parse(String(init?.body)) as { file_ids: string[] }).file_ids.filter((id) => state[id] === 'live' && !notMine.has(id));
    for (const id of ids) state[id] = 'trashed';
    return { ok: true, deleted: ids.length, deleted_ids: ids, folders_deleted: 0 };
  }
  if (init?.method === 'DELETE') {
    const id = url.pathname.split('/').pop()!;
    if (state[id] === 'live') state[id] = 'trashed';
    else if (url.searchParams.get('trash_only') !== '1') state[id] = 'erased';
    return { ok: true };
  }
  const live = Object.keys(state).filter((id) => state[id] === 'live');
  return { ok: true, request: REQUEST, uploads: live.map(upload), recipients: [] };
};

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(async () => {
  state = { one: 'live', two: 'live' };
  notMine = new Set();
  batchFails = undefined;
  toasts.length = 0;
  apiMock.mockImplementation(server);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/file-requests/fr_1']}>
          <Routes><Route path="/file-requests/:id" element={<FileRequestDetailPage />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await settle();
});
afterEach(() => {
  act(() => root!.unmount());
  container!.remove();
  apiMock.mockReset();
  document.body.innerHTML = '';
});

const settle = async () => {
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const button = (scope: ParentNode | null, label: string) =>
  [...(scope?.querySelectorAll('button') ?? [])].find((b) => (b.textContent?.trim() || b.getAttribute('aria-label')) === label);
const dialog = () => document.querySelector('[role="dialog"]');
/** `times` clicks, each its own event, the later ones while the first request is still on its way. */
const press = async (el: HTMLElement | null | undefined, what: string, times = 1) => {
  expect(el, what).toBeTruthy();
  for (let i = 0; i < times; i++) act(() => { el!.click(); });
  await settle();
};

async function deleteBoth(times = 1) {
  await press(container!.querySelector<HTMLElement>('input[aria-label="Select all"]'), 'Select all');
  await press(button(container, 'Delete'), 'Delete in the bulk bar');
  expect(dialog()?.textContent).toContain('Delete 2 files?');
  await press(button(dialog(), 'Delete'), 'Delete in the dialog', times);
}
const askToDelete = (name: string) => {
  const row = [...container!.querySelectorAll('[role="row"]')].find((r) => r.textContent?.includes(name));
  return press(button(row ?? null, 'Delete'), `Delete of ${name}`);
};

describe('FileRequestDetailPage delete', () => {
  it('says how many files went when all of them did', async () => {
    await deleteBoth();
    expect(toasts).toEqual([{ kind: 'success', title: 'Deleted', body: '2 files deleted.' }]);
    expect(dialog()).toBeNull();
  });

  it('a double click on Delete is one request and one message', async () => {
    await deleteBoth(2);
    expect(toasts).toEqual([{ kind: 'success', title: 'Deleted', body: '2 files deleted.' }]);
  });

  it('counts the files the server left where they are', async () => {
    notMine = new Set(['two']);
    await deleteBoth();
    expect(toasts).toEqual([{ kind: 'error', title: 'Some items could not be deleted', body: '1 deleted, 1 failed.' }]);
    expect(container!.textContent).not.toContain('one.pdf');
    expect(container!.textContent).toContain('two.pdf');
  });

  it('never says "deleted" when the server moved nothing', async () => {
    notMine = new Set(['one', 'two']);
    await deleteBoth();
    expect(toasts).toEqual([{ kind: 'error', title: 'Delete failed', body: 'The selected files could not be deleted.' }]);
  });

  it('gives the reason of a refused request, and keeps the question open', async () => {
    batchFails = new ApiError(403, JSON.stringify({ ok: false, error: 'This file is locked and cannot be deleted' }));
    await deleteBoth();
    expect(toasts).toEqual([{ kind: 'error', title: 'Delete failed', body: 'This file is locked and cannot be deleted' }]);
    expect(dialog()?.textContent).toContain('Delete 2 files?');
  });

  it('moves one file to the trash, however often the button is pressed', async () => {
    await askToDelete('one.pdf');
    await press(button(dialog(), 'Delete'), 'Delete in the dialog', 2);
    expect(state).toEqual({ one: 'trashed', two: 'live' });
    expect(toasts).toEqual([{ kind: 'success', title: 'Deleted', body: 'one.pdf was deleted.' }]);
    expect(dialog()).toBeNull();
  });

  it('never erases a file another device has already moved to the trash', async () => {
    await askToDelete('one.pdf');
    state.one = 'trashed';
    await press(button(dialog(), 'Delete'), 'Delete in the dialog');
    expect(state.one).toBe('trashed');
  });
});
