// A position tick (several a second) must redraw only the seek bar, times and
// lyrics, never the Up next list or the transport.
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

let queueRenders = 0;
vi.mock('@/components/audio/queue-panel', () => ({
  QueuePanel: () => { queueRenders++; return null; },
}));
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: () => Promise.resolve({ ok: true, files: [] }) };
});
vi.mock('@/lib/music-api', () => ({ recordPlay: () => Promise.resolve() }));

const { default: NowPlaying } = await import('./now-playing');
const { useMusicPlayer } = await import('@/stores/music-player');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('Now playing renders', () => {
  it('a position tick does not redraw Up next', () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(null, { status: 404 }))));
    act(() => useMusicPlayer.getState().playQueue([
      { fileId: 'f1', name: 'one.flac', title: 'One', artist: 'Band', durationMs: 200_000, listId: null },
    ], 0));
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter initialEntries={['/music/now-playing']}><NowPlaying /></MemoryRouter>
        </QueryClientProvider>,
      );
    });
    const before = queueRenders;
    expect(before).toBeGreaterThan(0);
    act(() => useMusicPlayer.setState({ position: 12 }));
    act(() => useMusicPlayer.setState({ position: 13 }));
    expect(queueRenders).toBe(before);
    expect(container.textContent).toContain('0:13');
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
});
