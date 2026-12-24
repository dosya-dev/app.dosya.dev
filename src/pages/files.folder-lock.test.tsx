import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// A folder below a password folder is refused as well. The page has to ask for
// the password of the LOCKED folder: the one that was opened has none, so it
// refused the right password.

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
vi.mock('@/lib/toast', () => ({
  toast: { info: () => {}, error: () => {}, success: () => {} },
}));

const { default: FilesPage } = await import('./files');
const { ApiError } = await import('@/api/client');
const { useWorkspace } = await import('@/stores/workspace');

const NOTE = 'Some items are not shown because they were deleted from a locked folder.';

type Folder = { name: string; parent: string | null; password?: string };

/** Vault (password) > Sub > Deep, and an open folder beside it. */
let folders: Record<string, Folder>;
/** Folder ids this person has unlocked. */
let unlocked: Set<string>;
/** An older server, or a lock this person cannot reach, does not name the folder. */
let answersWith: 'names' | 'old' | 'none';

const refuse = (body: Record<string, unknown>): never => { throw new ApiError(403, JSON.stringify({ ok: false, error: 'folder_locked', lock_mode: 'full_lock', ...body })); };
const closed = (id: string) => folders[id].password !== undefined && !unlocked.has(id);

function listing(params: URLSearchParams) {
  const id = params.get('folder_id');
  const page = { page: 1, per_page: 100, total_files: 1, total_pages: 1 };
  if (params.get('deleted') === '1') {
    return { ok: true, folders: [], files: [fileRow('trashed.txt')], breadcrumbs: [], pagination: page, ...(closed('vault') ? { locked_items_hidden: true } : {}) };
  }
  if (id) {
    const above: string[] = [];
    for (let at = folders[id].parent; at; at = folders[at].parent) above.unshift(at);
    const top = above.find(closed);
    if (top) {
      refuse({
        folder_id: id,
        ...(answersWith === 'names' ? { locked_folder_id: top, locked_folder_name: folders[top].name } : {}),
        ...(answersWith === 'none' ? { locked_folder_id: null, locked_folder_name: null } : {}),
      });
    }
    if (folders[id].password !== undefined && params.get('ut') !== `ut_${id}`) refuse({ folder_id: id });
  }
  return { ok: true, folders: [], files: [fileRow(`inside-${id}.txt`)], breadcrumbs: [], pagination: page };
}

const fileRow = (name: string) => ({
  id: `file_${name}`, name, size_bytes: 12, mime_type: 'text/plain', extension: '.txt',
  region: 'ap-southeast-2', created_at: 1_700_000_000, updated_at: 1_700_000_000, current_version: 1,
  lock_mode: 'none', is_hidden: 0, hidden_mode: 'none', uploaded_by: 'u_other', uploader_name: 'Someone',
  share_count: 0, comment_count: 0, is_synced: 0, origin: 'web', deleted_at: null,
});

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  useWorkspace.setState({ activeId: 'ws_1' });
});

beforeEach(() => {
  folders = {
    vault: { name: 'Vault', parent: null, password: 'outer' },
    sub: { name: 'Sub', parent: 'vault' },
    deep: { name: 'Deep', parent: 'sub' },
  };
  unlocked = new Set();
  answersWith = 'names';
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let go: NavigateFunction;

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  apiMock.mockReset();
  localStorage.clear();
  document.body.innerHTML = '';
});

function Navigator() {
  go = useNavigate();
  return null;
}

async function open(initial: string) {
  apiMock.mockImplementation(async (path: unknown, init?: { method?: string; body?: string }) => {
    const p = String(path);
    if (p.startsWith('/api/cloud/imports')) return { ok: true, jobs: [] };
    if (p.startsWith('/api/me/permissions')) {
      return {
        ok: true, user_id: 'u_me', role_id: 'role_under_test', role_name: 'Role', is_builtin: false,
        root_folder_id: null, root_folder_name: null, permissions: { delete_any_file: true },
      };
    }
    const unlock = /^\/api\/folders\/([^/]+)\/unlock$/.exec(p);
    if (unlock && init?.method === 'POST') {
      const folder = folders[unlock[1]];
      if (folder.password === undefined) throw new ApiError(400, JSON.stringify({ ok: false, error: 'This folder is not locked with a password' }));
      if ((JSON.parse(init.body!) as { password: string }).password !== folder.password) throw new ApiError(401, JSON.stringify({ ok: false, error: 'Incorrect password' }));
      unlocked.add(unlock[1]);
      return { ok: true, unlock_token: `ut_${unlock[1]}` };
    }
    if (p.startsWith('/api/files?')) return listing(new URL(p, 'https://x.test').searchParams);
    return { ok: true };
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[initial]}><Navigator /><FilesPage /></MemoryRouter>
      </QueryClientProvider>,
    );
    await Promise.resolve();
  });
  await settle();
}

const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const visit = async (to: string) => { await act(async () => { await go(to); }); await settle(); };
const text = () => container!.textContent ?? '';
const field = () => container!.querySelector<HTMLInputElement>('input[type="password"]');
const button = (label: string) => [...container!.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);

async function enter(password: string) {
  const input = field()!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, password);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => { button('Unlock')!.click(); });
  await settle();
}

const unlockCalls = () => apiMock.mock.calls.map(([p]) => String(p)).filter((p) => p.endsWith('/unlock'));
const listingCalls = () => apiMock.mock.calls.map(([p]) => String(p)).filter((p) => p.startsWith('/api/files?'));

describe('FilesPage: a folder below a password folder', () => {
  it('asks for the password of the locked folder, and opens with it', async () => {
    await open('/files?folder=deep');
    expect(text()).toContain('"Vault" is locked');
    await enter('outer');
    expect(unlockCalls()).toEqual(['/api/folders/vault/unlock']);
    expect(text()).toContain('inside-deep.txt');
    expect(field()).toBeNull();
    // The way up is open too, without asking for the same password again.
    await visit('/files?folder=vault');
    expect(text()).toContain('inside-vault.txt');
    expect(field()).toBeNull();
  });

  it('asks for the next locked folder on the way, with an empty field', async () => {
    folders.sub.password = 'inner';
    await open('/files?folder=deep');
    await enter('outer');
    expect(text()).toContain('"Sub" is locked');
    expect(field()!.value).toBe('');
    await enter('inner');
    expect(unlockCalls()).toEqual(['/api/folders/vault/unlock', '/api/folders/sub/unlock']);
    expect(text()).toContain('inside-deep.txt');
  });

  it('asks for no password when none that this person has would open it', async () => {
    answersWith = 'none';
    await open('/files?folder=deep');
    expect(field()).toBeNull();
    expect(text()).toContain('Could not load this folder');
    expect(text()).toContain('This folder is locked');
    expect(text()).not.toContain('Enter its password');
  });

  it('asks for the opened folder when the server names no other', async () => {
    answersWith = 'old';
    await open('/files?folder=vault');
    await enter('wrong');
    expect(text()).toContain('Incorrect password');
    await enter('outer');
    expect(unlockCalls()).toEqual(['/api/folders/vault/unlock', '/api/folders/vault/unlock']);
    expect(text()).toContain('inside-vault.txt');
    // The unlock is asked for once more with its token, not twice.
    expect(listingCalls()).toHaveLength(2);
  });

  it('shows in the trash what the unlock has opened', async () => {
    await open('/files?filter=deleted');
    expect(text()).toContain(NOTE);
    await visit('/files?folder=vault');
    await enter('outer');
    await visit('/files?filter=deleted');
    expect(text()).toContain('trashed.txt');
    expect(text()).not.toContain(NOTE);
  });
});
