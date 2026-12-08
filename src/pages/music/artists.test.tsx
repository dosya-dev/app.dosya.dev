import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { mountPage, type Mounted } from './browse.test-helpers';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
const { default: ArtistsPage } = await import('./artists');
const { default: TagAlbumPage } = await import('./tag-album');
const { useWorkspace } = await import('@/stores/workspace');
const { useMusicPlayer } = await import('@/stores/music-player');
const { act } = await import('react');
const { flush, song, stubMedia } = await import('./browse.test-helpers');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let m: Mounted | null = null;
beforeEach(() => { stubMedia(); useWorkspace.setState({ activeId: 'ws_1' }); useMusicPlayer.getState().clear(); apiMock.mockReset(); });
afterEach(() => { m?.unmount(); m = null; });

describe('Artists', () => {
  it('links each artist to its page', async () => {
    apiMock.mockResolvedValue({ ok: true, view: 'artists', items: [{ key: 'the lamps', artist: 'The Lamps', song_count: 1, album_count: 2, cover_file_id: 'f1' }], next_cursor: null, total: 1 });
    m = await mountPage(ArtistsPage, '/music/artists', '/music/artists');
    const a = m.container.querySelector('[data-artist="the lamps"]')!;
    expect(a.getAttribute('href')).toBe('/music/artists/the%20lamps');
    expect(a.textContent).toContain('The Lamps');
    expect(a.textContent).toContain('1 song · 2 albums');
  });
});

describe('Tag album', () => {
  it('shows the album from its songs and plays them in the order given', async () => {
    const items = [song(1, { album: 'Night', artist: 'Lamps', track_no: 1, year: 2019 }), song(2, { album: 'Night', artist: 'Lamps', track_no: 2, year: 2019 })];
    apiMock.mockResolvedValue({ ok: true, view: 'songs', items, next_cursor: null, total: 2, truncated: false });
    m = await mountPage(TagAlbumPage, '/music/albums/tags/:key', '/music/albums/tags/lamps%7Cnight');
    expect(apiMock.mock.calls[0][0]).toContain('album=lamps%7Cnight');
    expect(m.container.querySelector('h1')!.textContent).toBe('Night');
    expect(m.container.textContent).toContain('Lamps');
    await act(async () => { m!.container.querySelector<HTMLElement>('[data-action="play"]')!.click(); });
    await flush();
    expect(useMusicPlayer.getState().queue.map((q) => q.fileId)).toEqual(['f1', 'f2']);
  });
});
