import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// "Report" in the Files right-click menu (App Review Guideline 1.2), the rule
// the phone uses: offered on a file another member uploaded or a folder
// another member created, never on your own.

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
vi.mock('@/lib/toast', () => ({ toast: { info: () => {}, error: () => {}, success: () => {} } }));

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

const folder = (id: string, name: string, createdBy: string) => ({
  id, name, created_at: 1_700_000_000, updated_at: 1_700_000_000, file_count: 0, lock_mode: 'none', is_hidden: 0,
  hidden_mode: 'none', is_synced: 0, total_size_bytes: 0, content_updated_at: 1_700_000_000, region: null,
  uploader_name: null, share_count: 0, comment_count: 0, origin: null, created_by: createdBy,
});
const file = (id: string, name: string, uploadedBy: string) => ({
  id, name, size_bytes: 12, mime_type: 'text/plain', extension: '.txt', region: 'eu', created_at: 1_700_000_000,
  updated_at: 1_700_000_000, current_version: 1, lock_mode: 'none', is_hidden: 0, hidden_mode: 'none',
  uploaded_by: uploadedBy, uploader_name: 'Someone', share_count: 0, comment_count: 0, is_synced: 0, origin: 'web',
});

async function render() {
  apiMock.mockImplementation((path: unknown, init?: { method?: string }) => {
    const p = String(path);
    if (p.startsWith('/api/cloud/imports')) return Promise.resolve({ ok: true, jobs: [] });
    if (p.startsWith('/api/me/permissions')) {
      return Promise.resolve({
        ok: true, user_id: 'u_me', role_id: 'role_member', role_name: 'Member', is_builtin: true,
        root_folder_id: null, root_folder_name: null, permissions: { download_files: true },
      });
    }
    if (p === '/api/reports' && init?.method === 'POST') return Promise.resolve({ ok: true, reference: 'ct_1' });
    if (p.startsWith('/api/files?')) {
      return Promise.resolve({
        ok: true,
        folders: [folder('fo_mine', 'My folder', 'u_me'), folder('fo_theirs', 'Their folder', 'u_other')],
        files: [file('f_mine', 'mine.txt', 'u_me'), file('f_theirs', 'theirs.txt', 'u_other')],
        breadcrumbs: [], pagination: { page: 1, per_page: 100, total_files: 2, total_pages: 1 },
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
        <MemoryRouter initialEntries={['/files']}><FilesPage /></MemoryRouter>
      </QueryClientProvider>,
    );
  });
  for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

/** Right-clicks the row or card that shows `name` and returns the menu's labels. */
async function menuFor(name: string): Promise<string[]> {
  const label = [...container!.querySelectorAll<HTMLElement>('*')].find((el) => el.children.length === 0 && el.textContent?.trim() === name);
  expect(label, `no "${name}" on the page`).toBeDefined();
  await act(async () => {
    label!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 10 }));
  });
  return [...document.body.querySelectorAll('[role="menu"] button, [role="menu"] [role="menuitem"]')].map((b) => b.textContent?.trim() ?? '');
}

describe('FilesPage: Report', () => {
  it('is offered on a file someone else uploaded, not on your own', async () => {
    await render();
    expect(await menuFor('theirs.txt')).toContain('Report');
    expect(await menuFor('mine.txt')).not.toContain('Report');
  });

  it('is offered on a folder someone else created, not on your own', async () => {
    await render();
    expect(await menuFor('Their folder')).toContain('Report');
    expect(await menuFor('My folder')).not.toContain('Report');
  });

  it('opens the report form for that file and files it with the uploader', async () => {
    await render();
    await menuFor('theirs.txt');
    const report = [...document.body.querySelectorAll<HTMLElement>('[role="menu"] button, [role="menu"] [role="menuitem"]')]
      .find((b) => b.textContent?.trim() === 'Report')!;
    await act(async () => { report.click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });

    const dialog = document.body.querySelector<HTMLElement>('[data-testid="report-dialog"]')!;
    expect(dialog.textContent).toContain('You are reporting theirs.txt.');
    if (typeof window.PointerEvent === 'undefined') {
      (window as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = class extends MouseEvent {} as typeof MouseEvent;
    }
    await act(async () => { dialog.querySelector<HTMLElement>('[data-testid="report-reason-copyright"]')!.click(); });
    await act(async () => { dialog.querySelector<HTMLElement>('[data-testid="report-submit"]')!.click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });

    const sent = apiMock.mock.calls.find(([p]) => p === '/api/reports');
    expect(sent).toBeDefined();
    expect(JSON.parse((sent![1] as { body: string }).body)).toEqual({
      target_type: 'file', target_id: 'f_theirs', reason: 'copyright', target_name: 'theirs.txt',
      workspace_id: 'ws_1', reported_user_id: 'u_other',
    });
  });
});
