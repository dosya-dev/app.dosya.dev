import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: () => Promise.resolve({ ok: true, files: [] }) };
});
vi.mock('@/lib/music-api', () => ({ recordPlay: () => Promise.resolve() }));

const { default: NowPlaying } = await import('./now-playing');
const { useMusicPlayer, useNowPlayingTags } = await import('@/stores/music-player');
const { useWorkspace } = await import('@/stores/workspace');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(null, { status: 404 }))));
  useWorkspace.setState({ activeId: 'ws_1' });
  useMusicPlayer.getState().clear();
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mount(path = '/music/now-playing') {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() => {
    root!.render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[path]}>
          <NowPlaying />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

describe('Now playing', () => {
  it('says nothing is playing with an empty queue', () => {
    mount();
    expect(container!.textContent).toContain('Nothing is playing');
    expect(container!.querySelector('a[href="/music/songs"]')).not.toBeNull();
  });

  it('shows the song, its queue with artists, and switches to lyrics', () => {
    act(() => useMusicPlayer.getState().playQueue([
      { fileId: 'f1', name: 'one.flac', title: 'One', artist: 'Band', durationMs: 200_000, listId: null },
      { fileId: 'f2', name: 'two.mp3', title: 'Two', artist: 'Other', durationMs: 64_000, listId: null },
    ], 0));
    act(() => useNowPlayingTags.setState({ fileId: 'f1', tags: { lyrics: 'first line\nsecond line' }, artworkUrl: null }));
    mount();
    expect(container!.querySelector('h1')!.textContent).toBe('One');
    const rows = [...container!.querySelectorAll('[data-track]')];
    expect(rows).toHaveLength(2);
    expect(rows[1].textContent).toContain('Two');
    expect(rows[1].textContent).toContain('Other');
    expect(rows[1].textContent).toContain('1:04');

    act(() => (rows[1] as HTMLButtonElement).click());
    expect(useMusicPlayer.getState().index).toBe(1);
    expect(container!.querySelector('h1')!.textContent).toBe('Two');

    const lyricsTab = [...container!.querySelectorAll('button')].find((b) => b.textContent === 'Lyrics')!;
    act(() => lyricsTab.click());
    expect(container!.querySelector('[data-music-panel="lyrics"]')).not.toBeNull();
  });

  it('opens on lyrics from ?panel=lyrics and shows the file tags', () => {
    act(() => useMusicPlayer.getState().playQueue([
      { fileId: 'f1', name: 'one.flac', title: 'One', artist: 'Band', durationMs: 200_000, listId: null },
    ], 0));
    act(() => useNowPlayingTags.setState({ fileId: 'f1', tags: { lyrics: 'first line\nsecond line' }, artworkUrl: null }));
    mount('/music/now-playing?panel=lyrics');
    expect(container!.textContent).toContain('second line');
  });

  it('back goes to Listen now when the page was opened directly', () => {
    act(() => useMusicPlayer.getState().playQueue([
      { fileId: 'f1', name: 'one.flac', title: 'One', artist: 'Band', durationMs: 200_000, listId: null },
    ], 0));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() => {
      root!.render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/music/now-playing']}>
            <Routes>
              <Route path="/music/now-playing" element={<NowPlaying />} />
              <Route path="/music/listen" element={<div data-listen />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    const back = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Back')!;
    act(() => back.click());
    expect(container.querySelector('[data-listen]')).not.toBeNull();
  });
});
