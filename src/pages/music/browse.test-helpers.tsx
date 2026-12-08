// Shared by the Music browse-page tests (listen now, songs, artists, artist, tag album).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ComponentType } from 'react';
import { vi } from 'vitest';

/** jsdom has no media playback: stub it so the player store can start a queue. */
export function stubMedia() {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
}

export const flush = async () => {
  for (let i = 0; i < 3; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => { for (let j = 0; j < 10; j++) await Promise.resolve(); });
  }
};

export interface Mounted { container: HTMLDivElement; unmount(): void }

export async function mountPage(Page: ComponentType, route: string, entry: string): Promise<Mounted> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[entry]}><Routes><Route path={route} element={<Page />} /></Routes></MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
  return { container, unmount: () => { act(() => root.unmount()); container.remove(); } };
}

export const song = (n: number, over: Record<string, unknown> = {}) => ({
  file_id: `f${n}`, name: `s${n}.mp3`, folder_id: null, extension: 'mp3', size_bytes: 1000 * n, created_at: 1_700_000_000,
  title: `Song ${n}`, artist: `Artist ${n}`, album: `Album ${n}`, album_artist: null, track_no: n, disc_no: 1, year: 2020,
  genre: null, duration_ms: 180_000, has_artwork: 0, status: 'done', read_at: 1, ...over,
});
