import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { flush, mountPage, stubMedia, song, type Mounted } from './browse.test-helpers';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { default: SongsPage } = await import('./songs');
const { useWorkspace } = await import('@/stores/workspace');
const { useMusicPlayer } = await import('@/stores/music-player');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

const NOW = Math.floor(Date.now() / 1000);
const SONGS = [
  song(1, { title: 'Alpha', artist: 'Zed', created_at: NOW - 90 * 86400 }),
  song(2, { title: 'Bravo', artist: 'Amy', created_at: NOW - 86400 }),
  song(3, { title: 'Charlie', artist: 'Max', created_at: NOW - 2 * 86400, status: 'none' }),
];
let m: Mounted | null = null;
beforeEach(() => {
  stubMedia();
  useWorkspace.setState({ activeId: 'ws_1' });
  useMusicPlayer.getState().clear();
  apiMock.mockReset();
  apiMock.mockImplementation((p: unknown) => {
    const path = String(p);
    if (path.startsWith('/api/music/library?') && path.includes('top=1')) return Promise.resolve({ ok: true, view: 'songs', items: [SONGS[2], SONGS[0]], next_cursor: null, total: 2, truncated: false });
    if (path.startsWith('/api/music/library?')) return Promise.resolve({ ok: true, view: 'songs', items: SONGS, next_cursor: null, total: 3, truncated: false });
    if (path.startsWith('/api/favourites')) return Promise.resolve({ ok: true, files: [{ file_id: 'f2' }] });
    return Promise.resolve({ ok: true });
  });
});
afterEach(() => { m?.unmount(); m = null; });

const mount = async (entry = '/music/songs') => { m = await mountPage(SongsPage, '/music/songs', entry); return m.container; };
const titles = (c: HTMLElement) => [...c.querySelectorAll('[data-song-row]')].map((r) => r.querySelector('[data-cell="title"]')?.textContent);

describe('Songs', () => {
  it('lists songs and sorts by artist when the Artist heading is clicked', async () => {
    const c = await mount();
    expect(titles(c)).toEqual(['Alpha', 'Bravo', 'Charlie']);
    await act(async () => { c.querySelector<HTMLElement>('[data-sort="artist"]')!.click(); });
    expect(titles(c)).toEqual(['Bravo', 'Charlie', 'Alpha']);
    expect(c.querySelector('[data-sort="artist"]')!.closest('[role="columnheader"]')!.getAttribute('aria-sort')).toBe('ascending');
    await act(async () => { c.querySelector<HTMLElement>('[data-sort="artist"]')!.click(); });
    expect(titles(c)).toEqual(['Alpha', 'Charlie', 'Bravo']);
  });

  it('plays the shown order from the clicked row', async () => {
    const c = await mount();
    await act(async () => { c.querySelector<HTMLElement>('[data-sort="artist"]')!.click(); });
    await act(async () => { c.querySelectorAll<HTMLElement>('[data-song-row]')[1].click(); });
    await flush();
    const s = useMusicPlayer.getState();
    expect(s.queue.map((q) => q.fileId)).toEqual(['f2', 'f3', 'f1']);
    expect(s.index).toBe(1);
    expect(s.queue[0].sizeBytes).toBe(2000);
  });

  it('filters: favourites, recent, untagged', async () => {
    expect(titles(await mount('/music/songs?filter=favourites'))).toEqual(['Bravo']);
    m!.unmount();
    expect(titles(await mount('/music/songs?filter=recent'))).toEqual(['Bravo', 'Charlie']);
    m!.unmount();
    expect(titles(await mount('/music/songs?filter=untagged'))).toEqual(['Charlie']);
  });

  it('most played asks the server for top=1 and keeps its order', async () => {
    const c = await mount('/music/songs?filter=top');
    expect(apiMock.mock.calls.some((x) => String(x[0]).includes('top=1'))).toBe(true);
    expect(titles(c)).toEqual(['Charlie', 'Alpha']);
    expect(c.querySelector('[data-testid="top-note"]')).toBeNull();
  });

  it('passes the search to the library API', async () => {
    const c = await mount();
    const input = c.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'brav');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await new Promise((r) => setTimeout(r, 400));
    await flush();
    expect(apiMock.mock.calls.some((x) => String(x[0]).includes('q=brav'))).toBe(true);
  });
});
