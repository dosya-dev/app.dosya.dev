import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { default: MusicLayout } = await import('./layout');
const { useWorkspace } = await import('@/stores/workspace');
const { useSession } = await import('@/stores/session');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

const ws = (id: string, over: Record<string, unknown> = {}) => ({
  id, name: id, slug: id, icon_initials: 'W', icon_color: '#000', icon_image_url: null, owner_id: 'u1', role_id: 'r',
  music_enabled: 1, e2ee_mode: 0, ...over,
});

beforeEach(() => {
  // The intro has its own tests (intro.test.tsx): here it has been seen.
  localStorage.setItem('dosya.music.introSeen:ws_1', '1');
  useWorkspace.setState({ activeId: 'ws_1' });
  useSession.setState({ user: { id: 'u1' }, workspaces: [ws('ws_1')] } as never);
  apiMock.mockReset();
  apiMock.mockImplementation((p: unknown) => {
    if (typeof p === 'string' && p.startsWith('/api/me/permissions')) {
      return Promise.resolve({
        ok: true, user_id: 'u1', role_id: 'r', role_name: 'R', is_builtin: false, root_folder_id: null, root_folder_name: null,
        permissions: { access_files: true, access_music: true, delete_own_files: true },
      });
    }
    return Promise.resolve({ ok: true });
  });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  useSession.setState({ workspaces: null });
});

const flush = async () => {
  for (let i = 0; i < 4; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => { for (let j = 0; j < 10; j++) await Promise.resolve(); });
  }
};

async function mount(path = '/music/listen') {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/music" element={<MusicLayout />}>
              <Route index element={<Navigate to="/music/listen" replace />} />
              <Route path="listen" element={<p>listen page</p>} />
              <Route path="albums/tags/:key" element={<p>tag album page</p>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

const text = () => container!.textContent ?? '';
const tabs = () => [...container!.querySelectorAll<HTMLAnchorElement>('nav[data-music-tabs] a')];

describe('Music shell', () => {
  it('renders five tabs when on, Listen now lit', async () => {
    await mount('/music/listen');
    expect(tabs().map((a) => a.textContent?.trim())).toEqual(['Listen now', 'Playlists', 'Albums', 'Artists', 'Songs']);
    expect(tabs().map((a) => a.getAttribute('href'))).toEqual(['/music/listen', '/music/playlists', '/music/albums', '/music/artists', '/music/songs']);
    expect(tabs()[0].getAttribute('aria-current')).toBe('page');
    expect(text()).toContain('listen page');
  });

  it('redirects /music to /music/listen', async () => {
    await mount('/music');
    expect(text()).toContain('listen page');
  });

  it('keeps Albums lit on a tag album page', async () => {
    await mount('/music/albums/tags/k1');
    expect(tabs()[2].getAttribute('aria-current')).toBe('page');
  });

  it('shows "Music is not available" when off', async () => {
    useSession.setState({ workspaces: [ws('ws_1', { music_enabled: 0 })] } as never);
    await mount('/music/listen');
    expect(tabs()).toEqual([]);
    expect(text()).toContain('Music is not available in this workspace');
  });
});
