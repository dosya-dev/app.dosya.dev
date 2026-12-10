import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { flush, mountPage, stubMedia, song, type Mounted } from './browse.test-helpers';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { default: ListenNowPage } = await import('./listen-now');
const { useWorkspace } = await import('@/stores/workspace');
const { useMusicPlayer } = await import('@/stores/music-player');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

const list = (id: string, over: Record<string, unknown> = {}) => ({
  id, created_by: 'u1', kind: 'playlist', title: `List ${id}`, description: null, cover_file_id: null, home_folder_id: null, artist: null,
  album_type: null, release_date: null, genre: null, created_at: 1, updated_at: 2, access: 'owner', song_count: 2, duration_ms: 360_000,
  cover_file_ids: ['f1'], member_count: 0, is_shared: false, owner_name: 'Firat', ...over,
});
const tagAlbum = { key: 'a|b', album: 'Tagged', artist: 'Tagger', year: 2019, song_count: 9, duration_ms: 1, cover_file_id: 'f9' };

let m: Mounted | null = null;
beforeEach(() => {
  stubMedia();
  useWorkspace.setState({ activeId: 'ws_1' });
  useMusicPlayer.getState().clear();
  apiMock.mockReset();
  apiMock.mockImplementation((p: unknown) => {
    const path = String(p);
    if (path.startsWith('/api/music/home')) {
      return Promise.resolve({ ok: true, recent: [{ kind: 'list', list: list('l1') }, { kind: 'song', song: song(7) }], counts: { songs: 120, favourites: 3, recently_added: 5, most_played: 12, missing_tags: 2 } });
    }
    if (path.startsWith('/api/music/lists/l1/items')) {
      return Promise.resolve({ ok: true, items: [1, 2].map((n) => ({ file_id: `f${n}`, position: n - 1, added_by: 'u1', added_at: 1, name: `s${n}.mp3`, size_bytes: 500 * n, extension: 'mp3', meta: { title: `Song ${n}`, artist: 'A' } })), hidden_count: 0 });
    }
    if (path.startsWith('/api/music/lists?') && path.includes('kind=album')) return Promise.resolve({ ok: true, lists: [list('al1', { kind: 'album', artist: 'The Lamps' })] });
    if (path.startsWith('/api/music/lists?')) return Promise.resolve({ ok: true, lists: [list('l1'), list('l2', { access: 'viewer', created_by: 'u2' })] });
    if (path.startsWith('/api/music/library?') && path.includes('view=albums')) return Promise.resolve({ ok: true, view: 'albums', items: [tagAlbum], next_cursor: null, total: 1 });
    if (path.startsWith('/api/music/library?')) return Promise.resolve({ ok: true, view: 'songs', items: [song(1)], next_cursor: null, total: 120 });
    if (path.startsWith('/api/me/permissions')) return Promise.resolve({ ok: true, user_id: 'u1', role_id: 'r', permissions: undefined });
    return Promise.resolve({ ok: true });
  });
});
afterEach(() => { m?.unmount(); m = null; });

const mount = async () => { m = await mountPage(ListenNowPage, '/music/listen', '/music/listen'); return m.container; };

describe('Listen now', () => {
  it('shows the counts, the sections and the three buttons', async () => {
    const c = await mount();
    expect(c.textContent).toContain('120 songs · 1 album · 2 playlists');
    // The song total comes from /api/music/home: no songs library read on Listen now.
    expect(apiMock.mock.calls.some((x) => String(x[0]).includes('view=songs'))).toBe(false);
    for (const s of ['Upload music', 'New album', 'New playlist', 'Jump back in', 'Made for you', 'Your albums', 'From your song tags']) expect(c.textContent).toContain(s);
    expect(c.querySelector('[data-section="playlists"] [data-list-card="l1"]')).not.toBeNull();
    expect(c.querySelector('[data-tag-album="a|b"]')).not.toBeNull();
  });

  it('an empty library shows the compact empty state, not the empty sections', async () => {
    const base = apiMock.getMockImplementation()!;
    apiMock.mockImplementation((p: unknown) => String(p).startsWith('/api/music/home')
      ? Promise.resolve({ ok: true, recent: [], counts: { songs: 0, favourites: 0, recently_added: 0, most_played: 0, missing_tags: 0 } })
      : base(p));
    const c = await mount();
    expect(c.querySelector('[data-music-empty-library]')).not.toBeNull();
    expect(c.textContent).toContain('No songs yet');
    expect(c.querySelector('[data-testid="music-get-started"]')!.getAttribute('href')).toBe('/music/listen?intro=1');
    for (const s of ['Nothing played yet', 'Jump back in', 'Made for you', 'Your albums']) expect(c.textContent).not.toContain(s);
  });

  it('listen-now tile plays its list', async () => {
    const c = await mount();
    const tile = c.querySelector<HTMLElement>('[data-recent="list:l1"]')!;
    expect(tile.textContent).toContain('List l1');
    await act(async () => { tile.click(); });
    await flush();
    const s = useMusicPlayer.getState();
    expect(s.queue.map((q) => q.fileId)).toEqual(['f1', 'f2']);
    expect(s.queue[0].listId).toBe('l1');
    expect(s.queue[1].sizeBytes).toBe(1000);
  });

  it('a song tile plays that song', async () => {
    const c = await mount();
    await act(async () => { c.querySelector<HTMLElement>('[data-recent="song:f7"]')!.click(); });
    await flush();
    expect(useMusicPlayer.getState().queue.map((q) => q.fileId)).toEqual(['f7']);
    expect(useMusicPlayer.getState().queue[0].sizeBytes).toBe(7000);
  });

  it('made-for-you links carry filters', async () => {
    const c = await mount();
    const href = (k: string) => c.querySelector(`[data-shelf="${k}"]`)?.getAttribute('href');
    expect(href('favourites')).toBe('/music/songs?filter=favourites');
    expect(href('recent')).toBe('/music/songs?filter=recent');
    expect(href('top')).toBe('/music/songs?filter=top');
    expect(href('untagged')).toBe('/music/songs?filter=untagged');
    expect(c.querySelector('[data-shelf="top"]')!.textContent).toContain('12 songs');
    expect(c.querySelector('[data-shelf="top"]')!.textContent).toContain('Your last 30 days');
  });
});
