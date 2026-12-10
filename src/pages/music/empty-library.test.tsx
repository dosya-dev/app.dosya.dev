// Every Music tab, while the library has no songs, shows the compact "No songs yet" with Get started
// back to the intro instead of its own empty state; with songs it keeps its own.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import type { ComponentType } from 'react';
import { mountPage, stubMedia, type Mounted } from './browse.test-helpers';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
const pages: Array<[string, ComponentType]> = [
  ['playlists', (await import('./playlists')).default],
  ['albums', (await import('./albums')).default],
  ['artists', (await import('./artists')).default],
  ['songs', (await import('./songs')).default],
];
const { useWorkspace } = await import('@/stores/workspace');

vi.setConfig({ testTimeout: 20_000 });
beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let songs = 0;
let m: Mounted | null = null;
beforeEach(() => {
  stubMedia();
  useWorkspace.setState({ activeId: 'ws_1' });
  apiMock.mockReset();
  apiMock.mockImplementation((p: unknown) => {
    const path = String(p);
    if (path.startsWith('/api/music/home')) return Promise.resolve({ ok: true, recent: [], counts: { songs, favourites: 0, recently_added: 0, most_played: 0, missing_tags: 0 } });
    if (path.startsWith('/api/music/lists')) return Promise.resolve({ ok: true, lists: [] });
    if (path.startsWith('/api/music/library')) return Promise.resolve({ ok: true, view: 'songs', items: [], next_cursor: null, total: 0, truncated: false });
    return Promise.resolve({ ok: true });
  });
});
afterEach(() => { m?.unmount(); m = null; songs = 0; });

describe('Music tabs with an empty library', () => {
  for (const [name, Page] of pages) {
    it(`${name}: points back to the intro`, async () => {
      m = await mountPage(Page, `/music/${name}`, `/music/${name}`);
      const box = m.container.querySelector('[data-music-empty-library]');
      expect(box).not.toBeNull();
      expect(box!.textContent).toContain('No songs yet');
      expect(m.container.querySelector('[data-testid="music-get-started"]')!.getAttribute('href')).toBe('/music/listen?intro=1');
    });

    it(`${name}: keeps its own empty state once a song exists`, async () => {
      songs = 3;
      m = await mountPage(Page, `/music/${name}`, `/music/${name}`);
      expect(m.container.querySelector('[data-music-empty-library]')).toBeNull();
    });
  }
});
