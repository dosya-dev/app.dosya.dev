import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { flush, mountPage, stubMedia, song, type Mounted } from './browse.test-helpers';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
const { default: ArtistPage } = await import('./artist');
const { useWorkspace } = await import('@/stores/workspace');
const { useMusicPlayer } = await import('@/stores/music-player');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

// Deliberately not in album order: the page has to sort them.
const SONGS = [
  song(1, { artist: 'The Lamps', album: 'Late', year: 2022, track_no: 1, title: 'L1' }),
  song(2, { artist: 'The Lamps', album: 'Early', year: 2018, track_no: 2, title: 'E2' }),
  song(3, { artist: 'The Lamps', album: 'Early', year: 2018, track_no: 1, title: 'E1' }),
  song(4, { artist: 'The Lamps', album: 'Late', year: 2022, track_no: 2, title: 'L2' }),
];
let m: Mounted | null = null;
beforeEach(() => {
  stubMedia();
  useWorkspace.setState({ activeId: 'ws_1' });
  useMusicPlayer.getState().clear();
  apiMock.mockReset();
  apiMock.mockImplementation((p: unknown) => {
    const path = String(p);
    if (path.includes('view=artists')) return Promise.resolve({ ok: true, view: 'artists', items: [{ key: 'lamps', artist: 'The Lamps', song_count: 4, album_count: 2, cover_file_id: 'f1' }], next_cursor: null, total: 1 });
    if (path.includes('view=albums')) return Promise.resolve({ ok: true, view: 'albums', items: [{ key: 'lamps|early', album: 'Early', artist: 'The Lamps', year: 2018, song_count: 2, duration_ms: 1, cover_file_id: 'f3' }], next_cursor: null, total: 1 });
    if (path.startsWith('/api/music/library?')) return Promise.resolve({ ok: true, view: 'songs', items: SONGS, next_cursor: null, total: 4, truncated: false });
    return Promise.resolve({ ok: true });
  });
});
afterEach(() => { m?.unmount(); m = null; });

describe('Artist', () => {
  it('artist page queues tracks in album order', async () => {
    m = await mountPage(ArtistPage, '/music/artists/:key', '/music/artists/lamps');
    const c = m.container;
    expect(c.querySelector('h1')!.textContent).toBe('The Lamps');
    expect(c.querySelector('[data-tag-album="lamps|early"]')).not.toBeNull();
    expect(apiMock.mock.calls.some((x) => String(x[0]).includes('artist=lamps') && String(x[0]).includes('view=songs'))).toBe(true);
    // Two library reads (songs, albums); the name and cover come from the songs.
    expect(apiMock.mock.calls.filter((x) => String(x[0]).startsWith('/api/music/library?'))).toHaveLength(2);
    expect(apiMock.mock.calls.some((x) => String(x[0]).includes('view=artists'))).toBe(false);
    await act(async () => { c.querySelector<HTMLElement>('[data-action="play"]')!.click(); });
    await flush();
    const s = useMusicPlayer.getState();
    expect(s.queue.map((q) => q.title)).toEqual(['E1', 'E2', 'L1', 'L2']);
    expect(s.queue[0].sizeBytes).toBe(3000);
  });

  it('a row starts from that song in the same order', async () => {
    m = await mountPage(ArtistPage, '/music/artists/:key', '/music/artists/lamps');
    await act(async () => { m!.container.querySelectorAll<HTMLElement>('[data-song-row]')[2].click(); });
    await flush();
    const s = useMusicPlayer.getState();
    expect(s.queue.map((q) => q.title)).toEqual(['E1', 'E2', 'L1', 'L2']);
    expect(s.index).toBe(2);
  });

  it('an artist with more than 500 songs: every page is read and Play queues them all', async () => {
    const many = Array.from({ length: 1200 }, (_, n) => song(n, { artist: 'The Lamps', album: 'Big', year: 2020, track_no: n + 1, title: `T${n}` }));
    apiMock.mockImplementation((p: unknown) => {
      const path = String(p);
      if (path.includes('view=albums')) return Promise.resolve({ ok: true, view: 'albums', items: [], next_cursor: null, total: 0 });
      if (path.startsWith('/api/music/library?')) {
        const from = Number(new URLSearchParams(path.split('?')[1]).get('cursor') ?? 0);
        const next = from + 500 < many.length ? String(from + 500) : null;
        return Promise.resolve({ ok: true, view: 'songs', items: many.slice(from, from + 500), next_cursor: next, total: many.length, truncated: false });
      }
      return Promise.resolve({ ok: true });
    });
    m = await mountPage(ArtistPage, '/music/artists/:key', '/music/artists/lamps');
    for (let i = 0; i < 5; i++) await flush();
    const songCalls = apiMock.mock.calls.map((x) => String(x[0])).filter((x) => x.includes('view=songs'));
    expect(songCalls, JSON.stringify(songCalls)).toHaveLength(3);
    expect(songCalls.every((x) => x.includes('limit=500'))).toBe(true);
    expect(m.container.textContent).toContain('1,200 songs');
    await act(async () => { m!.container.querySelector<HTMLElement>('[data-action="play"]')!.click(); });
    await flush();
    expect(useMusicPlayer.getState().queue).toHaveLength(1200);
  });
});
