import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { default: AlbumMemoriesSettingsPage } = await import('./memories-settings');
const { ApiError } = await import('@/api/client');
const { useWorkspace } = await import('@/stores/workspace');
const { useSession } = await import('@/stores/session');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const photo = (id: string) => ({ id, name: `${id}.jpg`, size_bytes: 1, mime_type: 'image/jpeg', folder_id: null, created_at: 1, updated_at: 1, current_version: 1, lock_mode: 'none', taken_at: 1 });
let prefs: unknown;
let flag: 0 | 1;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  flag = 1;
  prefs = { ok: true, memories_off: false, hidden_days: ['12-09'], dismissed: [{ key: 'month:2026-11', created_at: 5 }], hidden_files: [photo('f1')] };
  useWorkspace.setState({ activeId: 'ws_1' });
  apiMock.mockReset();
  apiMock.mockImplementation((p: string, init?: RequestInit) => {
    if (p.startsWith('/api/me/permissions')) return Promise.resolve({ ok: true, permissions: { access_album: true, access_files: true } });
    if (p.startsWith('/api/albums/memories/prefs') && !init?.method) return prefs instanceof Error ? Promise.reject(prefs) : Promise.resolve(prefs);
    return Promise.resolve({ ok: true, rev: 3 });
  });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  useSession.setState({ workspaces: null });
});

const flush = async () => {
  for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};

async function mount() {
  useSession.setState({ workspaces: [{ id: 'ws_1', album_enabled: 1, album_memories_enabled: flag, e2ee_mode: 0 }] } as never);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/album/photos/memories']}>
          <Routes>
            <Route path="/album/photos/memories" element={<AlbumMemoriesSettingsPage />} />
            <Route path="/album/photos" element={<div data-testid="photos-page" />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

const q = (sel: string) => document.body.querySelector<HTMLElement>(sel);
const click = async (el: Element | null) => {
  expect(el).not.toBeNull();
  await act(async () => { (el as HTMLElement).click(); });
  await flush();
};
const body = (path: string, method: string) =>
  apiMock.mock.calls.filter((c) => c[0] === path && (c[1] as RequestInit | undefined)?.method === method).map((c) => JSON.parse(String((c[1] as RequestInit).body)));
const showAgainIn = (testid: string) => q(`[data-testid="${testid}"] button`);

describe('Memories settings page', () => {
  it('the switch shows the state and turning it off puts memories_off: true', async () => {
    await mount();
    const sw = q('[data-testid="memories-switch"]')!;
    expect(sw.getAttribute('role')).toBe('switch');
    expect(sw.getAttribute('aria-checked')).toBe('true');
    await click(sw);
    expect(body('/api/albums/memories/prefs', 'PUT')).toEqual([{ workspace_id: 'ws_1', memories_off: true }]);
  });

  it('turning it back on puts memories_off: false', async () => {
    prefs = { ok: true, memories_off: true, hidden_days: [], dismissed: [], hidden_files: [] };
    await mount();
    expect(q('[data-testid="memories-switch"]')!.getAttribute('aria-checked')).toBe('false');
    await click(q('[data-testid="memories-switch"]'));
    expect(body('/api/albums/memories/prefs', 'PUT')).toEqual([{ workspace_id: 'ws_1', memories_off: false }]);
  });

  it('lists the hidden memory by its month and Show again undismisses its key', async () => {
    await mount();
    expect(q('[data-testid="hidden-memories"]')!.textContent).toContain('November 2026');
    await click(showAgainIn('hidden-memories'));
    expect(body('/api/albums/memories/dismiss', 'DELETE')).toEqual([{ workspace_id: 'ws_1', key: 'month:2026-11' }]);
  });

  it('lists the hidden day and Show again undismisses day:MM-DD', async () => {
    await mount();
    expect(q('[data-testid="hidden-days"]')!.textContent).toMatch(/December/);
    await click(showAgainIn('hidden-days'));
    expect(body('/api/albums/memories/dismiss', 'DELETE')).toEqual([{ workspace_id: 'ws_1', key: 'day:12-09' }]);
  });

  it('lists the hidden photo and Show again unhides it', async () => {
    await mount();
    await click(showAgainIn('hidden-photos'));
    expect(body('/api/albums/memories/hidden-files', 'DELETE')).toEqual([{ workspace_id: 'ws_1', file_ids: ['f1'] }]);
  });

  it('an empty list says Nothing hidden', async () => {
    prefs = { ok: true, memories_off: false, hidden_days: [], dismissed: [], hidden_files: [] };
    await mount();
    expect(document.body.textContent!.match(/Nothing hidden/g)).toHaveLength(3);
  });

  it('a role without access to Files gets a calm note, not an error', async () => {
    prefs = new ApiError(403, JSON.stringify({ error: "You don't have access to the files page" }));
    await mount();
    expect(q('[data-testid="memories-no-access"]')!.textContent).toBe("Your role can't open Files, so there are no memories to show.");
    expect(q('[data-testid="memories-settings-error"]')).toBeNull();
  });

  it('a failed or rate-limited load offers Try again', async () => {
    prefs = new ApiError(429, JSON.stringify({ error: 'Too many requests' }));
    await mount();
    expect(q('[data-testid="memories-settings-error"]')!.textContent).toContain('Try again');
  });

  it('goes back to Photos when Memories are not on for the workspace', async () => {
    flag = 0;
    await mount();
    expect(q('[data-testid="photos-page"]')).not.toBeNull();
  });
});
