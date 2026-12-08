import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { flush, mountPage, song, stubMedia, type Mounted } from './browse.test-helpers';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { default: SongsPage } = await import('./songs');
const { useWorkspace } = await import('@/stores/workspace');
const { useMusicPlayer } = await import('@/stores/music-player');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

const num = (n: number) => String(n).padStart(4, '0');
const make = (from: number, to: number, over: (n: number) => Record<string, unknown> = () => ({})) =>
  Array.from({ length: to - from }, (_, i) => song(from + i, { title: `T${num(from + i)}`, artist: `A${num(1000 - (from + i))}`, ...over(from + i) }));

// Page 1 holds 450 songs (cursor "450"), page 2 holds 30 more, one of them a repeat of page 1's last song.
let page2Gate: Promise<void> = Promise.resolve();
let favIds: string[] = [];
const PAGE1 = () => make(0, 450);
const PAGE2 = () => [song(449, { title: `T${num(449)}`, artist: `A${num(1000 - 449)}` }), ...make(450, 479)];

let m: Mounted | null = null;
beforeEach(() => {
  stubMedia();
  useWorkspace.setState({ activeId: 'ws_1' });
  useMusicPlayer.getState().clear();
  page2Gate = Promise.resolve();
  favIds = [];
  apiMock.mockReset();
  apiMock.mockImplementation((p: unknown) => {
    const path = String(p);
    if (path.startsWith('/api/music/library?')) {
      if (path.includes('cursor=450')) return page2Gate.then(() => ({ ok: true, view: 'songs', items: PAGE2(), next_cursor: null, total: 479, truncated: false }));
      return Promise.resolve({ ok: true, view: 'songs', items: PAGE1(), next_cursor: '450', total: 479, truncated: false });
    }
    if (path.startsWith('/api/favourites')) return Promise.resolve({ ok: true, files: favIds.map((file_id) => ({ file_id })) });
    return Promise.resolve({ ok: true });
  });
});
afterEach(() => { m?.unmount(); m = null; });

const mount = async (entry = '/music/songs') => { m = await mountPage(SongsPage, '/music/songs', entry); return m.container; };
const rowIds = (c: HTMLElement) => [...c.querySelectorAll('[data-song-row]')].map((r) => r.getAttribute('data-song-row'));
const pageCalls = () => apiMock.mock.calls.filter((x) => String(x[0]).startsWith('/api/music/library?')).map((x) => String(x[0]));
const click = async (e: Element | null) => { await act(async () => { (e as HTMLElement).click(); }); await flush(); };

describe('Songs paging', () => {
  it('draws 200 rows at a time and fetches the second page via next_cursor when Show more runs out of loaded rows', async () => {
    const c = await mount();
    expect(rowIds(c)).toHaveLength(200);
    expect(pageCalls()).toHaveLength(1);
    await click(c.querySelector('[data-testid="show-more-songs"]'));
    expect(rowIds(c)).toHaveLength(400);
    expect(pageCalls()).toHaveLength(1);
    await click(c.querySelector('[data-testid="show-more-songs"]'));
    expect(pageCalls()).toHaveLength(2);
    expect(pageCalls()[1]).toContain('cursor=450');
    // 450 + 29 new songs; the repeat of T0449 is not drawn twice.
    expect(rowIds(c)).toHaveLength(479);
    expect(new Set(rowIds(c)).size).toBe(rowIds(c).length);
  });

  it('a non-default sort loads every page before drawing the table', async () => {
    const c = await mount();
    let release!: () => void;
    page2Gate = new Promise((r) => { release = r; });
    await click(c.querySelector('[data-sort="artist"]'));
    expect(c.querySelector('[data-song-row]')).toBeNull();
    expect(c.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(pageCalls()[1]).toContain('cursor=450');
    await act(async () => { release(); });
    await flush();
    const ids = rowIds(c);
    expect(ids).toHaveLength(200);
    // Artist names run backwards through the ids, so the last song comes first, and it comes from page 2.
    expect(ids[0]).toBe('f478');
  });

  it('a filter loads every page before drawing, and finds songs on the later page', async () => {
    favIds = ['f470'];
    const c = await mount('/music/songs?filter=favourites');
    expect(pageCalls()).toHaveLength(2);
    expect(rowIds(c)).toEqual(['f470']);
  });

  it('keeps focus on the sort heading after a click', async () => {
    const c = await mount();
    const btn = c.querySelector<HTMLElement>('[data-sort="album"]')!;
    btn.focus();
    page2Gate = Promise.resolve();
    await click(btn);
    expect(document.activeElement).toBe(c.querySelector('[data-sort="album"]'));
    expect(c.querySelector('[data-sort="album"]')).toBe(btn);
  });

  it('a failed page while loading everything shows one error and asks again only on Try again', async () => {
    let fail = true;
    apiMock.mockImplementation((p: unknown) => {
      const path = String(p);
      if (path.startsWith('/api/music/library?')) {
        if (path.includes('cursor=450')) return fail ? Promise.reject(new Error('boom')) : Promise.resolve({ ok: true, view: 'songs', items: PAGE2(), next_cursor: null, total: 479, truncated: false });
        return Promise.resolve({ ok: true, view: 'songs', items: PAGE1(), next_cursor: '450', total: 479, truncated: false });
      }
      if (path.startsWith('/api/favourites')) return Promise.resolve({ ok: true, files: [] });
      return Promise.resolve({ ok: true });
    });
    const c = await mount();
    await click(c.querySelector('[data-sort="artist"]'));
    for (let i = 0; i < 5; i++) await flush();
    expect(pageCalls()).toHaveLength(2);
    expect(c.querySelectorAll('[data-testid="songs-load-error"]')).toHaveLength(1);
    expect(c.querySelector('[data-song-row]')).toBeNull();
    fail = false;
    await click(c.querySelector('[data-testid="songs-retry"]'));
    for (let i = 0; i < 3; i++) await flush();
    expect(pageCalls()).toHaveLength(3);
    expect(c.querySelector('[data-testid="songs-load-error"]')).toBeNull();
    expect(rowIds(c)[0]).toBe('f478');
  });
});
