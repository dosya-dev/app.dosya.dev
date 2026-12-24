import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { useMusicLists, useMusicLibrary, useCreateMusicList, useReorderMusicItems, musicQueryKey } = await import('./use-music');
const { useMusicEnabled } = await import('./use-music-enabled');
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

const workspace = (over: Record<string, unknown>) => ({
  id: 'ws_1', name: 'W', slug: 'w', icon_initials: 'W', icon_color: '#000', icon_image_url: null, owner_id: 'u1', role_id: 'r', ...over,
});

describe('useMusicEnabled', () => {
  it('is true only for music_enabled 1, no e2ee and access_music', async () => {
    for (const [ws, perm, want] of [
      [workspace({ music_enabled: 1, e2ee_mode: 0 }), true, true],
      [workspace({ music_enabled: 0, e2ee_mode: 0 }), true, false],
      [workspace({ music_enabled: 1, e2ee_mode: 1 }), true, false],
      [workspace({ music_enabled: 1, e2ee_mode: 0 }), false, false],
    ] as const) {
      apiMock.mockImplementation((p: unknown) => typeof p === 'string' && p.startsWith('/api/me/permissions')
        ? Promise.resolve({ ok: true, user_id: 'u1', role_id: 'r', role_name: 'R', is_builtin: false, root_folder_id: null, root_folder_name: null, permissions: { access_music: perm } })
        : Promise.resolve({ ok: true }));
      useSession.setState({ workspaces: [ws] } as never);
      qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const r = await renderHook(useMusicEnabled);
      expect(r.current, JSON.stringify([ws, perm])).toBe(want);
      act(() => root!.unmount()); container!.remove(); root = null;
    }
  });
});

describe('use-music', () => {
  it('useMusicLists lists the active workspace lists by kind', async () => {
    apiMock.mockResolvedValue({ ok: true, lists: [{ id: 'ml_1' }] });
    const r = await renderHook(() => useMusicLists('playlist'));
    expect(r.current.data).toEqual([{ id: 'ml_1' }]);
    expect(apiMock).toHaveBeenCalledWith('/api/music/lists?workspace_id=ws_1&kind=playlist');
  });

  it('useMusicLibrary reads the library view', async () => {
    apiMock.mockResolvedValue({ ok: true, view: 'songs', items: [], next_cursor: null, total: 0, truncated: false });
    const r = await renderHook(() => useMusicLibrary({ view: 'songs' }));
    expect(r.current.data?.total).toBe(0);
  });

  it('a mutation invalidates the music root', async () => {
    apiMock.mockResolvedValue({ ok: true, list: { id: 'ml_2' } });
    const spy = vi.spyOn(qc, 'invalidateQueries');
    const r = await renderHook(useCreateMusicList);
    await act(async () => { await r.current.mutateAsync({ kind: 'playlist', title: 'T' }); });
    expect(spy).toHaveBeenCalledWith({ queryKey: musicQueryKey('ws_1') });
  });

  it('invalidates the workspace the write was made in when the workspace switches mid-mutation', async () => {
    let release: (v: unknown) => void = () => {};
    apiMock.mockImplementation(() => new Promise((r) => { release = r; }));
    const spy = vi.spyOn(qc, 'invalidateQueries');
    const r = await renderHook(useCreateMusicList);
    let pending: Promise<unknown>;
    await act(async () => { pending = r.current.mutateAsync({ kind: 'playlist', title: 'T' }); });
    act(() => { useWorkspace.setState({ activeId: 'ws_2' }); });
    await act(async () => { release({ ok: true, list: { id: 'ml_3' } }); await pending; });
    expect(spy).toHaveBeenCalledWith({ queryKey: musicQueryKey('ws_1') });
    expect(spy).not.toHaveBeenCalledWith({ queryKey: musicQueryKey('ws_2') });
  });
});

describe('moving songs in a list', () => {
  const FIRST = { id: 'l1', fileIds: ['b', 'a', 'c'] };
  const SECOND = { id: 'l1', fileIds: ['b', 'c', 'a'] };
  /** What each request asked for, in the order the requests arrived. */
  let puts: Array<{ workspace_id: string; file_ids: string[] }>;
  /** Answers one open request each. The server stores an order at the moment it answers. */
  let open: Array<(error?: Error) => void>;
  let stored: string[];

  beforeEach(() => {
    puts = []; open = []; stored = ['a', 'b', 'c'];
    apiMock.mockImplementation((_path: string, init: { body: string }) => new Promise((resolve, reject) => {
      const put = JSON.parse(init.body) as (typeof puts)[number];
      puts.push(put);
      open.push((error) => { if (error) reject(error); else { stored = put.file_ids; resolve({ ok: true }); } });
    }));
  });

  const moveTwice = async () => {
    const r = await renderHook(useReorderMusicItems);
    await act(async () => { r.current.mutate(FIRST); r.current.mutate(SECOND); });
  };
  /** Answers what is open, the newest request first, until nothing is. */
  const answerAll = async () => { while (open.length > 0) { open.pop()!(); await flush(); } };

  it('keeps the last of two quick moves, also when the first request is the slower one', async () => {
    await moveTwice();
    await answerAll();
    expect(puts.map((p) => p.file_ids)).toEqual([FIRST.fileIds, SECOND.fileIds]);
    expect(stored).toEqual(SECOND.fileIds);
  });

  it('stores a move that had to wait in the workspace it was made in', async () => {
    await moveTwice();
    act(() => { useWorkspace.setState({ activeId: 'ws_2' }); });
    await answerAll();
    expect(puts.map((p) => p.workspace_id)).toEqual(['ws_1', 'ws_1']);
    expect(stored).toEqual(SECOND.fileIds);
  });

  it('stores a move that had to wait when the one before it failed', async () => {
    await moveTwice();
    open.shift()!(new Error('offline'));
    await flush();
    await answerAll();
    expect(stored).toEqual(SECOND.fileIds);
  });

  it('stores a move that had to wait although the window is hidden by then', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    try {
      await moveTwice();
      await answerAll();
      expect(stored).toEqual(SECOND.fileIds);
    } finally { visibility.mockRestore(); }
  });
});
