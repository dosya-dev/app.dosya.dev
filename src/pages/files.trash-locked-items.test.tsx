import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// The trash leaves out what was deleted from a locked folder this member has
// not unlocked. The page has to say so: somebody whose unlock has run out would
// otherwise take the deleted file for gone.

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

const NOTE = 'Some items are not shown because they were deleted from a locked folder. Unlock the folder to see them.';
const STORAGE = 'Items in the trash still count against your storage.';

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

const trashedFile = (name: string) => ({
  id: `file_${name}`, name, size_bytes: 12, mime_type: 'text/plain', extension: '.txt',
  region: 'ap-southeast-2', created_at: 1_700_000_000, updated_at: 1_700_000_000, current_version: 1,
  lock_mode: 'none', is_hidden: 0, hidden_mode: 'none', uploaded_by: 'u_other', uploader_name: 'Someone',
  share_count: 0, comment_count: 0, is_synced: 0, origin: 'web', deleted_at: 1_700_000_500,
});

type Page = { files: ReturnType<typeof trashedFile>[]; locked?: boolean };

async function render(pages: Page[], initial = '/files?filter=deleted') {
  apiMock.mockImplementation((path: unknown) => {
    const p = String(path);
    if (p.startsWith('/api/cloud/imports')) return Promise.resolve({ ok: true, jobs: [] });
    if (p.startsWith('/api/me/permissions')) {
      return Promise.resolve({
        ok: true, user_id: 'u_me', role_id: 'role_under_test', role_name: 'Role', is_builtin: false,
        root_folder_id: null, root_folder_name: null, permissions: { delete_any_file: true },
      });
    }
    if (p.startsWith('/api/files?')) {
      const page = Number(new URL(p, 'https://x.test').searchParams.get('page') ?? '1');
      const at = pages[page - 1];
      return Promise.resolve({
        ok: true, folders: [], files: at.files, breadcrumbs: [],
        ...(at.locked ? { locked_items_hidden: true } : {}),
        pagination: { page, per_page: 100, total_files: at.files.length, total_pages: pages.length },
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
  });
  await settle();
}

const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const text = () => container!.textContent ?? '';
const times = (s: string) => text().split(s).length - 1;
const button = (label: string) => [...container!.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);

describe('FilesPage: items the trash leaves out', () => {
  it('says that items from a locked folder are not shown, beside the ones that are', async () => {
    await render([{ files: [trashedFile('notes.txt')], locked: true }]);
    expect(text()).toContain('notes.txt');
    expect(text()).toContain(STORAGE);
    expect(times(NOTE)).toBe(1);
  });

  it('says nothing when nothing was left out', async () => {
    await render([{ files: [trashedFile('notes.txt')] }]);
    expect(text()).toContain('notes.txt');
    expect(text()).not.toContain(NOTE);
  });

  it('says it once, in place of "Trash is empty", when nothing else is left', async () => {
    await render([{ files: [], locked: true }]);
    expect(times(NOTE)).toBe(1);
    expect(text()).not.toContain('Trash is empty');
  });

  it('still calls an empty trash empty', async () => {
    await render([{ files: [] }]);
    expect(text()).toContain('Trash is empty');
    expect(text()).not.toContain(NOTE);
  });

  it('leads on to the next page from one on which nothing may be shown', async () => {
    await render([{ files: [], locked: true }, { files: [trashedFile('later.txt')] }]);
    expect(text()).toContain('Page 1 of 2');
    await act(async () => { button('Next')!.click(); });
    await settle();
    expect(text()).toContain('later.txt');
  });

  // The API sends no note beside a search term, so that the term cannot be
  // used to find out names. The page must not call the trash empty either.
  it('does not call the trash empty when a search finds nothing in it', async () => {
    await render([{ files: [] }], '/files?filter=deleted&q=budget');
    expect(text()).toContain('No files match your search');
    expect(text()).not.toContain('Trash is empty');
  });
});
