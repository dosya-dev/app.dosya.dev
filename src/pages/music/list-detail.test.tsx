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
const toastError = vi.fn();
vi.mock('@/lib/toast', () => ({ toast: { error: (...a: unknown[]) => toastError(...a), success: vi.fn(), info: vi.fn() } }));

const { default: ListDetailPage } = await import('./list-detail');
const { ApiError } = await import('@/api/client');
const { useWorkspace } = await import('@/stores/workspace');
const { useSession } = await import('@/stores/session');
const { useMusicPlayer } = await import('@/stores/music-player');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const base = {
  id: 'l1', created_by: 'u1', kind: 'playlist', title: 'Road trip', description: 'Long drives', cover_file_id: null, home_folder_id: null,
  artist: null, album_type: null, release_date: null, genre: null, created_at: 1, updated_at: 2, access: 'owner', song_count: 3,
  duration_ms: 540_000, cover_file_ids: ['f1', 'f2', 'f3'], member_count: 0, is_shared: false, owner_name: 'Firat Kaya',
};
const ALBUM = {
  kind: 'album', title: 'Night Drive', artist: 'The Lamps', album_type: 'ep', release_date: '2026-03-14', genre: 'Synthwave', home_folder_id: 'fo1',
  cover_file_id: 'img1', description: 'Late-night sketches',
};
const item = (n: number) => ({
  file_id: `f${n}`, position: n - 1, added_by: 'u1', added_at: 1_700_000_000, name: `s${n}.mp3`, size_bytes: 1000 * n, extension: 'mp3',
  meta: { title: `Song ${n}`, artist: `Artist ${n}`, album: `Album ${n}`, duration_ms: 180_000 },
});

let access = 'owner';
let asAlbum = false;
let hidden = 0;
let reorderError: unknown = null;
let order = [1, 2, 3];
let holdGets = false;
let holdNextGets = false;
let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  access = 'owner'; asAlbum = false; hidden = 0; reorderError = null; order = [1, 2, 3]; holdGets = false; holdNextGets = false;
  toastError.mockReset();
  useWorkspace.setState({ activeId: 'ws_1' });
  useSession.setState({ user: { id: 'u1' } } as never);
  apiMock.mockReset();
  apiMock.mockImplementation((p: unknown, init?: { method?: string }) => {
    const path = String(p);
    if (path.startsWith('/api/music/lists/l1/items')) {
      if (init?.method === 'PUT') {
        if (reorderError) return Promise.reject(reorderError);
        order = (JSON.parse((init as { body: string }).body).file_ids as string[]).map((f) => Number(f.slice(1)));
        holdGets = holdNextGets;
        return Promise.resolve({ ok: true });
      }
      // A slow refetch: the answer never arrives within the test, so only the cache can show the new order.
      if (holdGets) return new Promise(() => {});
      return Promise.resolve({ ok: true, items: order.map((n) => (asAlbum ? { ...item(n), meta: { ...item(n).meta, track_no: n + 6 } } : item(n))), hidden_count: hidden });
    }
    if (path.startsWith('/api/music/lists/l1')) return Promise.resolve(asAlbum
      ? { ok: true, list: { ...base, ...ALBUM, access }, members: [{ principal_type: 'workspace', principal_id: 'ws_1', role: 'viewer' }], home_folder: { id: 'fo1', state: 'ok', can_upload: true } }
      : { ok: true, list: { ...base, access }, members: [], home_folder: null });
    return Promise.resolve({ ok: true });
  });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
});

const flush = async () => {
  for (let i = 0; i < 3; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => { for (let j = 0; j < 10; j++) await Promise.resolve(); });
  }
};

async function mount(entry = '/music/lists/l1') {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes><Route path="/music/lists/:id" element={<ListDetailPage />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

const click = async (el: Element | null) => { await act(async () => { (el as HTMLElement).click(); }); await flush(); };
const text = () => container!.textContent ?? '';
const rows = () => [...container!.querySelectorAll<HTMLElement>('[data-song-row]')];
const openMenu = async (el: Element | null) => {
  await act(async () => {
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      el!.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }));
    }
  });
  await flush();
};
const menuItem = (label: string) => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => e.textContent?.includes(label)) ?? null;
const putCalls = () => apiMock.mock.calls.filter((c) => (c[1] as { method?: string } | undefined)?.method === 'PUT');
const itemGets = () => apiMock.mock.calls.filter((c) => String(c[0]).startsWith('/api/music/lists/l1/items') && !(c[1] as { method?: string } | undefined)?.method);

const titles = () => rows().map((r) => r.querySelector('.font-medium')?.textContent);

describe('Music list detail (playlist)', () => {
  it('renders the header and the song rows', async () => {
    await mount();
    expect(text()).toContain('Road trip');
    expect(text()).toContain('Long drives');
    expect(rows()).toHaveLength(3);
    expect(rows()[0].textContent).toContain('Song 1');
    expect(rows()[0].textContent).toContain('Artist 1');
    expect(rows()[0].textContent).toContain('3:00');
  });

  it('viewer sees no Add songs, Share or Remove', async () => {
    access = 'viewer';
    await mount();
    expect(rows()).toHaveLength(3);
    expect(container!.querySelector('[data-action="add-songs"]')).toBeNull();
    expect(container!.querySelector('[data-action="share"]')).toBeNull();
    expect(container!.querySelector('[data-row-menu]')).toBeNull();
    expect(rows()[0].getAttribute('draggable')).toBeNull();
    expect(text()).toContain('You can listen');
  });

  it('owner: ?share=1 opens the Share dialog and Done removes the param', async () => {
    await mount('/music/lists/l1?share=1');
    expect(document.body.querySelector('[data-testid="share-dialog"]')).not.toBeNull();
    await click(document.body.querySelector('[data-testid="share-done"]'));
    expect(apiMock.mock.calls.some((c) => (c[1] as { method?: string } | undefined)?.method === 'PUT' && String(c[0]).includes('/members'))).toBe(true);
    expect(document.body.querySelector('[data-testid="share-dialog"]')).toBeNull();
  });

  it('share dialog hidden from non-owners', async () => {
    access = 'editor';
    await mount('/music/lists/l1?share=1');
    expect(container!.querySelector('[data-action="share"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="share-dialog"]')).toBeNull();
  });

  it('contributor sees Add songs but no reorder', async () => {
    access = 'contributor';
    await mount();
    expect(container!.querySelector('[data-action="add-songs"]')).not.toBeNull();
    expect(container!.querySelector('[data-action="share"]')).toBeNull();
    expect(container!.querySelector('[data-row-menu]')).toBeNull();
    expect(rows()[0].getAttribute('draggable')).toBeNull();
    expect(text()).toContain('You can add songs');
  });

  it('row click plays from that index', async () => {
    await mount();
    const playQueue = vi.fn();
    useMusicPlayer.setState({ playQueue } as never);
    await click(rows()[1]);
    expect(playQueue).toHaveBeenCalledTimes(1);
    const [tracks, start] = playQueue.mock.calls[0];
    expect(start).toBe(1);
    expect(tracks).toHaveLength(3);
    expect(tracks[1]).toMatchObject({ fileId: 'f2', title: 'Song 2', artist: 'Artist 2', durationMs: 180_000, listId: 'l1', sizeBytes: 2000 });
  });

  it('stale reorder refetches and toasts', async () => {
    reorderError = new ApiError(409, JSON.stringify({ error: 'stale_order' }));
    await mount();
    const before = itemGets().length;
    await openMenu(rows()[0].querySelector('[data-row-menu]'));
    expect(menuItem('Move down')).not.toBeNull();
    await click(menuItem('Move down'));
    expect(putCalls()).toHaveLength(1);
    expect(JSON.parse((putCalls()[0][1] as { body: string }).body).file_ids).toEqual(['f2', 'f1', 'f3']);
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(itemGets().length).toBeGreaterThan(before);
  });

  it('hidden_count footer shown', async () => {
    hidden = 2;
    await mount();
    expect(text()).toContain('2 songs you can’t open are not shown.');
  });

  it('no footer when nothing is hidden', async () => {
    await mount();
    expect(text()).not.toContain('not shown');
  });

  it('delete asks "Are you sure?"', async () => {
    await mount();
    await openMenu(container!.querySelector('[data-testid="list-menu"]'));
    await click(menuItem('Delete playlist'));
    const dialog = document.body.querySelector('[data-testid="delete-list-dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain('Are you sure?');
    expect(apiMock.mock.calls.some((c) => (c[1] as { method?: string } | undefined)?.method === 'DELETE')).toBe(false);
  });

  it('editor sees Move up, Move down and Remove in the row menu', async () => {
    access = 'editor';
    await mount();
    await openMenu(rows()[1].querySelector('[data-row-menu]'));
    expect(menuItem('Move up')).not.toBeNull();
    expect(menuItem('Move down')).not.toBeNull();
    expect(menuItem('Remove from playlist')).not.toBeNull();
    expect(container!.querySelector('[data-action="share"]')).toBeNull();
    expect(rows()[0].getAttribute('draggable')).toBe('true');
  });

  it('a successful reorder keeps the new order while the refetch is still on its way', async () => {
    holdNextGets = true;
    await mount();
    expect(titles()).toEqual(['Song 1', 'Song 2', 'Song 3']);
    await openMenu(rows()[0].querySelector('[data-row-menu]'));
    await click(menuItem('Move down'));
    expect(putCalls()).toHaveLength(1);
    expect(titles()).toEqual(['Song 2', 'Song 1', 'Song 3']);
    expect(toastError).not.toHaveBeenCalled();
  });

  it('two quick moves stay on screen while both are stored, whichever request is answered first', async () => {
    const serve = apiMock.getMockImplementation()!;
    const open: Array<() => void> = [];
    apiMock.mockImplementation((p: unknown, init?: { method?: string }) => (init?.method === 'PUT'
      ? new Promise((resolve) => { open.push(() => resolve(serve(p, init))); })
      : serve(p, init)));
    await mount();
    for (const row of [0, 1]) {
      await openMenu(rows()[row].querySelector('[data-row-menu]'));
      await click(menuItem('Move down'));
    }
    expect(titles()).toEqual(['Song 2', 'Song 3', 'Song 1']);
    while (open.length > 0) {
      await act(async () => { open.pop()!(); });
      await flush();
      expect(titles()).toEqual(['Song 2', 'Song 3', 'Song 1']);
    }
    expect(order).toEqual([2, 3, 1]);
  });

  it('renders the dates from unix seconds', async () => {
    await mount();
    // added_at 1_700_000_000 s = 14 Nov 2023 (22:13 UTC; the 15th east of UTC+1:47).
    expect(rows()[0].textContent).toMatch(/Nov 1[45], 2023/);
  });

  it('album detail numbers tracks from 1', async () => {
    asAlbum = true;
    await mount();
    expect(rows()).toHaveLength(3);
    // The tags say track 7, 8, 9; an album the member made counts from 1, in its own order.
    expect(rows().map((r) => r.querySelector('[data-song-num], .tabular-nums')?.textContent?.trim())).toEqual(['1', '2', '3']);
  });

  it('album detail shows the label, artist, meta line, chosen cover and Who can listen', async () => {
    asAlbum = true;
    await mount();
    expect(text()).toContain('EP · 2026');
    expect(container!.querySelector('[data-testid="album-artist"]')?.textContent).toBe('The Lamps');
    expect(container!.querySelector('[data-testid="album-meta"]')?.textContent).toBe('3 songs, 9 min · Released March 14, 2026 · Synthwave · Made by Firat Kaya');
    expect(container!.querySelector('[data-list-cover="chosen"] img')?.getAttribute('src')).not.toContain('noraw');
    expect(container!.querySelector('[data-testid="who-can-listen"]')?.textContent).toContain('Everyone in this workspace');
    expect(container!.querySelector('[data-action="edit-album"]')).not.toBeNull();
    expect(container!.querySelector('[data-action="upload-songs"]')).not.toBeNull();
  });

  it('a viewer of an album can neither edit nor upload', async () => {
    asAlbum = true;
    access = 'viewer';
    await mount();
    expect(container!.querySelector('[data-action="edit-album"]')).toBeNull();
    expect(container!.querySelector('[data-action="upload-songs"]')).toBeNull();
  });
});
