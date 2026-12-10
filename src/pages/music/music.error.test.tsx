// A failed load in the Music pages shows the error state with Try again, never the empty copy;
// a 404/403 on a detail page keeps its "not found" copy (no retry).
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { ApiError } = await import('@/api/client');
const { default: MusicLayout } = await import('./layout');
const { default: ListenNowPage } = await import('./listen-now');
const { default: AlbumsPage } = await import('./albums');
const { default: PlaylistsPage } = await import('./playlists');
const { default: ArtistsPage } = await import('./artists');
const { default: ListDetailPage } = await import('./list-detail');
const { default: ArtistPage } = await import('./artist');
const { default: TagAlbumPage } = await import('./tag-album');
const { useWorkspace } = await import('@/stores/workspace');
const { useSession } = await import('@/stores/session');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

const PERMS = {
  ok: true, user_id: 'u1', role_id: 'r', role_name: 'R', is_builtin: false, root_folder_id: null, root_folder_name: null,
  permissions: { access_files: true, access_music: true, create_folders: true, upload_files: true },
};
const list = (id: string, over: Record<string, unknown> = {}) => ({
  id, created_by: 'u1', kind: 'playlist', title: `List ${id}`, description: null, cover_file_id: null, home_folder_id: null, artist: null,
  album_type: null, release_date: null, genre: null, created_at: 1, updated_at: 2, access: 'owner', song_count: 2, duration_ms: 360_000,
  cover_file_ids: ['f1'], member_count: 0, is_shared: false, owner_name: 'Firat', ...over,
});
const song = (n: number) => ({
  file_id: `f${n}`, name: `s${n}.mp3`, folder_id: null, extension: 'mp3', size_bytes: 1000, created_at: 1,
  title: `Song ${n}`, artist: 'The Lamps', album: 'Night', album_artist: null, track_no: n, disc_no: 1, year: 2020,
  genre: null, duration_ms: 180_000, has_artwork: 0, status: 'done', read_at: 1,
});
const item = (n: number) => ({
  file_id: `f${n}`, position: n - 1, added_by: 'u1', added_at: 1, name: `s${n}.mp3`, size_bytes: 1000, extension: 'mp3',
  meta: { title: `Song ${n}`, artist: 'A', duration_ms: 1000 },
});

/** Paths that fail (substring match) and with what. Cleared to let a retry succeed. */
let failing: Record<string, unknown> = {};
const boom = () => new ApiError(500, JSON.stringify({ ok: false, error: 'Server is having a moment' }));

function answer(path: string): unknown {
  if (path.startsWith('/api/me/permissions')) return PERMS;
  if (path.startsWith('/api/music/home')) return { ok: true, recent: [{ kind: 'song', song: song(1) }], counts: { songs: 4, favourites: 0, recently_added: 0, most_played: 0, missing_tags: 0 } };
  if (path.startsWith('/api/music/lists/l1/items')) return { ok: true, items: [item(1), item(2)], hidden_count: 0 };
  if (path.startsWith('/api/music/lists/l1')) return { ok: true, list: list('l1'), members: [], home_folder: null };
  if (path.startsWith('/api/music/lists?') && path.includes('kind=album')) return { ok: true, lists: [list('al1', { kind: 'album', title: 'My Album' })] };
  if (path.startsWith('/api/music/lists?')) return { ok: true, lists: [list('p1', { title: 'My Playlist' })] };
  if (path.startsWith('/api/music/library?') && path.includes('view=albums')) return { ok: true, view: 'albums', items: [{ key: 'k1', album: 'Tagged', artist: 'Tagger', year: 2019, song_count: 9, duration_ms: 1, cover_file_id: 'f9' }], next_cursor: null, total: 1 };
  if (path.startsWith('/api/music/library?') && path.includes('view=artists')) return { ok: true, view: 'artists', items: [{ key: 'a1', artist: 'The Lamps', song_count: 2, album_count: 1, cover_file_id: 'f1' }], next_cursor: null, total: 1 };
  if (path.startsWith('/api/music/library?') && path.includes('view=songs')) return { ok: true, view: 'songs', items: [song(1), song(2)], next_cursor: null, total: 2 };
  return { ok: true };
}

let root: Root | null = null;
let el: HTMLDivElement | null = null;

beforeEach(() => {
  failing = {};
  localStorage.setItem('dosya.music.introSeen:ws_1', '1');
  useWorkspace.setState({ activeId: 'ws_1' });
  useSession.setState({ user: { id: 'u1' }, workspaces: [{ id: 'ws_1', name: 'W', slug: 'w', icon_initials: 'W', icon_color: '#000', icon_image_url: null, owner_id: 'u1', role_id: 'r', music_enabled: 1, e2ee_mode: 0 }] } as never);
  apiMock.mockReset();
  apiMock.mockImplementation((p: unknown) => {
    const path = String(p);
    const hit = Object.keys(failing).find((k) => path.includes(k));
    if (hit) return Promise.reject(failing[hit]);
    return Promise.resolve(answer(path));
  });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  el?.remove();
  root = null; el = null;
  useSession.setState({ workspaces: null });
});

const flush = async () => {
  for (let i = 0; i < 4; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => { for (let j = 0; j < 10; j++) await Promise.resolve(); });
  }
};

async function mount(Page: ComponentType, route: string, entry: string, layout = false) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
  await act(async () => {
    root!.render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            {layout
              ? <Route path="/music" element={<MusicLayout />}><Route path="listen" element={<p>listen page</p>} /></Route>
              : <Route path={route} element={<Page />} />}
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

const text = () => el!.textContent ?? '';
const errors = () => [...el!.querySelectorAll('[data-testid="error-state"]')];
const calls = (needle: string) => apiMock.mock.calls.filter((c) => String(c[0]).includes(needle)).length;
async function retry(i = 0) {
  const btn = [...errors()[i].querySelectorAll('button')].find((b) => /try again/i.test(b.textContent ?? ''));
  expect(btn).toBeTruthy();
  await act(async () => { btn!.click(); });
  await flush();
}

describe('Music gate (layout)', () => {
  it('a failed permission fetch shows the error state, not "Music is not available", and Try again refetches', async () => {
    failing = { '/api/me/permissions': boom() };
    await mount(MusicLayout, '', '/music/listen', true);
    expect(errors()).toHaveLength(1);
    expect(text()).not.toContain('Music is not available');
    expect(text()).not.toContain('listen page');
    const before = calls('/api/me/permissions');
    failing = {};
    await retry();
    expect(calls('/api/me/permissions')).toBeGreaterThan(before);
    expect(errors()).toHaveLength(0);
    expect(text()).toContain('listen page');
  });
});

describe('Listen now', () => {
  it('each failed section shows its own error state, not its empty copy, and Try again refetches it', async () => {
    failing = { '/api/music/home': boom(), 'kind=playlist': boom(), 'kind=album': boom(), 'view=albums': boom() };
    await mount(ListenNowPage, '/music/listen', '/music/listen');
    for (const id of ['jump-back-in', 'playlists', 'your-albums', 'tag-albums']) {
      expect(el!.querySelector(`[data-section="${id}"] [data-testid="error-state"]`), id).toBeTruthy();
    }
    expect(text()).not.toContain('Nothing played yet');
    expect(text()).not.toContain('No playlists yet');
    expect(text()).toContain('Server is having a moment');
    failing = {};
    // Retry one at a time: each refetches its own query.
    for (const id of ['jump-back-in', 'playlists', 'your-albums', 'tag-albums']) {
      const btn = el!.querySelector<HTMLButtonElement>(`[data-section="${id}"] [data-testid="error-state"] button`)!;
      await act(async () => { btn.click(); });
      await flush();
      expect(el!.querySelector(`[data-section="${id}"] [data-testid="error-state"]`), id).toBeNull();
    }
    expect(text()).toContain('Song 1');
    expect(text()).toContain('My Playlist');
    expect(text()).toContain('My Album');
    expect(text()).toContain('Tagged');
  });
});

describe('Albums', () => {
  it('failed "Your albums" and tag albums show error states with working retries', async () => {
    failing = { 'kind=album': boom(), 'view=albums': boom() };
    await mount(AlbumsPage, '/music/albums', '/music/albums');
    expect(el!.querySelector('[data-section="your-albums"] [data-testid="error-state"]')).toBeTruthy();
    expect(el!.querySelector('[data-section="tag-albums"] [data-testid="error-state"]')).toBeTruthy();
    expect(text()).not.toContain('No albums yet');
    const before = calls('view=albums');
    failing = {};
    await retry(0);
    await retry(0);
    expect(calls('view=albums')).toBeGreaterThan(before);
    expect(errors()).toHaveLength(0);
    expect(text()).toContain('My Album');
    expect(text()).toContain('Tagged');
  });
});

describe('Playlists', () => {
  it('a failed load shows the error state, not "No playlists yet", and Try again loads them', async () => {
    failing = { 'kind=playlist': boom() };
    await mount(PlaylistsPage, '/music/playlists', '/music/playlists');
    expect(errors()).toHaveLength(1);
    expect(text()).not.toContain('No playlists yet');
    failing = {};
    await retry();
    expect(errors()).toHaveLength(0);
    expect(text()).toContain('My Playlist');
  });
});

describe('Artists', () => {
  it('a failed load shows the error state, not "No artists yet", and Try again loads them', async () => {
    failing = { 'view=artists': boom() };
    await mount(ArtistsPage, '/music/artists', '/music/artists');
    expect(errors()).toHaveLength(1);
    expect(text()).not.toContain('No artists yet');
    failing = {};
    await retry();
    expect(errors()).toHaveLength(0);
    expect(text()).toContain('The Lamps');
  });
});

describe('List detail', () => {
  it('a 404 keeps "We couldn’t find this playlist" with no retry', async () => {
    failing = { '/api/music/lists/l1': new ApiError(404, JSON.stringify({ ok: false, error: 'not_found' })) };
    await mount(ListDetailPage, '/music/lists/:id', '/music/lists/l1');
    expect(text()).toContain('We couldn’t find this playlist');
    expect(errors()).toHaveLength(0);
  });

  it('a 403 keeps the not-found copy too', async () => {
    failing = { '/api/music/lists/l1': new ApiError(403, JSON.stringify({ ok: false, error: 'forbidden' })) };
    await mount(ListDetailPage, '/music/lists/:id', '/music/lists/l1');
    expect(text()).toContain('We couldn’t find this playlist');
    expect(errors()).toHaveLength(0);
  });

  it('any other failure shows the error state and Try again loads the list', async () => {
    failing = { '/api/music/lists/l1': boom() };
    await mount(ListDetailPage, '/music/lists/:id', '/music/lists/l1');
    expect(errors()).toHaveLength(1);
    expect(text()).not.toContain('We couldn’t find this playlist');
    failing = {};
    await retry();
    expect(text()).toContain('List l1');
    // The tracks failed with it (same path prefix): their own Try again loads them.
    if (errors().length) await retry();
    expect(errors()).toHaveLength(0);
    expect(text()).toContain('Song 1');
  });

  it('failed tracks show the error state, not "No songs yet", and Try again loads them', async () => {
    failing = { '/api/music/lists/l1/items': boom() };
    await mount(ListDetailPage, '/music/lists/:id', '/music/lists/l1');
    expect(text()).toContain('List l1');
    expect(errors()).toHaveLength(1);
    expect(text()).not.toContain('No songs yet');
    failing = {};
    await retry();
    expect(errors()).toHaveLength(0);
    expect(text()).toContain('Song 1');
  });
});

describe('Artist', () => {
  it('a 404 keeps "We couldn’t find this artist"', async () => {
    failing = { 'view=songs': new ApiError(404, JSON.stringify({ ok: false, error: 'music_not_enabled' })) };
    await mount(ArtistPage, '/music/artists/:key', '/music/artists/a1');
    expect(text()).toContain('We couldn’t find this artist');
    expect(errors()).toHaveLength(0);
  });

  it('any other failure shows the error state and Try again loads the artist', async () => {
    failing = { 'view=songs': boom() };
    await mount(ArtistPage, '/music/artists/:key', '/music/artists/a1');
    expect(errors()).toHaveLength(1);
    expect(text()).not.toContain('We couldn’t find this artist');
    failing = {};
    await retry();
    expect(errors()).toHaveLength(0);
    expect(text()).toContain('Song 1');
  });
});

describe('Tag album', () => {
  it('a 403 keeps "We couldn’t find this album"', async () => {
    failing = { 'view=songs': new ApiError(403, JSON.stringify({ ok: false, error: 'forbidden' })) };
    await mount(TagAlbumPage, '/music/albums/tags/:key', '/music/albums/tags/k1');
    expect(text()).toContain('We couldn’t find this album');
    expect(errors()).toHaveLength(0);
  });

  it('any other failure shows the error state and Try again loads the album', async () => {
    failing = { 'view=songs': boom() };
    await mount(TagAlbumPage, '/music/albums/tags/:key', '/music/albums/tags/k1');
    expect(errors()).toHaveLength(1);
    expect(text()).not.toContain('We couldn’t find this album');
    failing = {};
    await retry();
    expect(errors()).toHaveLength(0);
    expect(text()).toContain('Song 1');
  });
});
