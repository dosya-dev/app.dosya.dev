import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { useAlbums, useAlbumItems, useArchivePhotos, albumsQueryKey } = await import('./use-albums');
const { useAlbumEnabled } = await import('./use-album-enabled');
const { useWorkspace } = await import('@/stores/workspace');
const { useSession } = await import('@/stores/session');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let qc: QueryClient;

beforeEach(() => {
  apiMock.mockReset();
  useWorkspace.setState({ activeId: 'ws_1' });
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  useSession.setState({ workspaces: null });
});

const flush = async () => { await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); }); };

async function renderHook<T>(hook: () => T): Promise<{ current: T }> {
  const out = { current: undefined as T };
  function Probe() { out.current = hook(); return null; }
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<QueryClientProvider client={qc}><Probe /></QueryClientProvider>); });
  await flush();
  return out;
}

function permissions(map: Record<string, boolean>) {
  return (p: unknown) => {
    if (typeof p === 'string' && p.startsWith('/api/me/permissions')) {
      return Promise.resolve({ ok: true, user_id: 'u1', role_id: 'r', role_name: 'R', is_builtin: false, root_folder_id: null, root_folder_name: null, permissions: map });
    }
    return Promise.resolve({ ok: true });
  };
}

const workspace = (over: Record<string, unknown>) => ({
  id: 'ws_1', name: 'W', slug: 'w', icon_initials: 'W', icon_color: '#000', icon_image_url: null, owner_id: 'u1', role_id: 'r', ...over,
});

describe('useAlbumEnabled', () => {
  it('is true only for album_enabled 1, no e2ee and access_album', async () => {
    apiMock.mockImplementation(permissions({ access_album: true }));
    useSession.setState({ workspaces: [workspace({ album_enabled: 1, e2ee_mode: 0 })] } as never);
    expect((await renderHook(useAlbumEnabled)).current).toBe(true);
  });

  it('is false when the switch is off, the workspace is encrypted, or the role lacks access_album', async () => {
    for (const [ws, perms] of [
      [workspace({ album_enabled: 0, e2ee_mode: 0 }), { access_album: true }],
      [workspace({ album_enabled: 1, e2ee_mode: 1 }), { access_album: true }],
      [workspace({ album_enabled: 1, e2ee_mode: 0 }), { access_album: false }],
      [workspace({}), { access_album: true }],
    ] as const) {
      apiMock.mockImplementation(permissions(perms));
      useSession.setState({ workspaces: [ws] } as never);
      qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const r = await renderHook(useAlbumEnabled);
      expect(r.current, JSON.stringify([ws, perms])).toBe(false);
      act(() => root!.unmount()); container!.remove(); root = null;
    }
  });
});

describe('use-albums', () => {
  it('useAlbums lists the active workspace albums', async () => {
    apiMock.mockResolvedValue({ ok: true, albums: [{ id: 'alb_1', title: 'Trip' }] });
    const r = await renderHook(useAlbums);
    expect(r.current.data).toEqual([{ id: 'alb_1', title: 'Trip' }]);
    expect(apiMock).toHaveBeenCalledWith('/api/albums?workspace_id=ws_1');
  });

  it('useAlbumItems pages the album route in the Library shape', async () => {
    apiMock.mockResolvedValue({
      ok: true, total: 1, counts: { '2024-07': 1 }, next_cursor: null,
      months: [{ key: '2024-07', label: 'July 2024', files: [{ id: 'f1', name: 'a.jpg', taken_at: 1 }] }],
    });
    const r = await renderHook(() => useAlbumItems('alb_1'));
    expect(String(apiMock.mock.calls[0][0])).toMatch(/^\/api\/albums\/alb_1\/items\?/);
    expect(r.current.total).toBe(1);
    expect(r.current.files.map((f) => f.id)).toEqual(['f1']);
  });

  it('a write invalidates the album list and the workspace library keys', async () => {
    apiMock.mockResolvedValue({ ok: true, changed: 2 });
    const spy = vi.spyOn(qc, 'invalidateQueries');
    const r = await renderHook(useArchivePhotos);
    await act(async () => { await r.current.mutateAsync({ fileIds: ['a', 'b'] }); });
    const keys = spy.mock.calls.map(([f]) => JSON.stringify((f as { queryKey: unknown }).queryKey));
    expect(keys).toContain(JSON.stringify(albumsQueryKey('ws_1')));
    expect(keys).toContain(JSON.stringify(['library', 'ws_1']));
  });
});
