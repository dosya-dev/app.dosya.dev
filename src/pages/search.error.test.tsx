import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const SearchPage = (await import('./search')).default;
const { useWorkspace } = await import('@/stores/workspace');
const { resetContentSearchState } = await import('@/lib/ai-search');
const { ApiError } = await import('@/api/client');

const NAMES = {
  ok: true, files: [{ id: 'f1', name: 'lease-2026.pdf', size_bytes: 10, mime_type: 'application/pdf', extension: 'pdf', region: 'eu', folder_id: null, uploaded_by: 'u', created_at: 1, uploader_name: 'Ada' }],
  folders: [], shared: [], file_requests: [], pagination: { total_files: 1, total_folders: 0, total_shares: 0, total_requests: 0 },
};

let root: Root | null = null;
let container: HTMLDivElement;

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  resetContentSearchState();
  // Content search finds nothing, so only the name search decides what shows.
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, files: [], partial: false }), { status: 200, headers: { 'Content-Type': 'application/json' } })));
  useWorkspace.setState({ activeId: 'ws_1' });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container.remove();
  root = null;
  apiMock.mockReset();
  vi.unstubAllGlobals();
});

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const searchCalls = () => apiMock.mock.calls.filter(([p]) => String(p).startsWith('/api/search')).length;

describe('SearchPage: a failed search', () => {
  it('shows the error with the server reason, not "No results found", and Try again searches again', async () => {
    let fail = true;
    apiMock.mockImplementation(async (path: string) => {
      if (!path.startsWith('/api/search')) return { ok: true };
      if (fail) throw new ApiError(500, JSON.stringify({ error: 'Search is unavailable right now' }));
      return NAMES;
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    await act(async () => {
      root = createRoot(container);
      root.render(<MemoryRouter initialEntries={['/search?q=lease']}><SearchPage /></MemoryRouter>);
    });
    await flush();
    expect(container.querySelector('[data-testid="error-state"]')).not.toBeNull();
    expect(container.textContent).toContain("Couldn't search files");
    expect(container.textContent).toContain('Search is unavailable right now');
    expect(container.textContent).not.toContain('No results found');

    fail = false;
    const before = searchCalls();
    const retry = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'))!;
    await act(async () => { retry.click(); });
    await flush();
    expect(searchCalls()).toBe(before + 1);
    expect(container.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(container.textContent).toContain('lease-2026.pdf');
  });
});
