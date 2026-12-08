import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { default: AlbumsPage } = await import('./albums');
const { useWorkspace } = await import('@/stores/workspace');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

const album = {
  id: 'ml_a', created_by: 'u1', kind: 'album', title: 'Night Drive', description: null, cover_file_id: 'img1', home_folder_id: 'fo1',
  artist: 'The Lamps', album_type: 'ep', release_date: '2026-03-14', genre: null, created_at: 1, updated_at: 2, access: 'owner', song_count: 4,
  duration_ms: 900_000, cover_file_ids: ['s1'], member_count: 0, is_shared: false, owner_name: 'Firat Kaya',
};
const tagAlbum = { key: 'lamps|night', album: 'Tagged Album', artist: 'Tag Artist', year: 2019, song_count: 9, duration_ms: 1, cover_file_id: 's9' };

let perms: Record<string, boolean> | undefined;
let root: Root | null = null;
let container: HTMLDivElement | null = null;
beforeEach(() => {
  perms = undefined;
  useWorkspace.setState({ activeId: 'ws_1' });
  apiMock.mockReset();
  apiMock.mockImplementation((p: unknown) => {
    const path = String(p);
    if (path.startsWith('/api/music/lists?')) return Promise.resolve({ ok: true, lists: [album] });
    if (path.startsWith('/api/music/library?')) return Promise.resolve({ ok: true, view: 'albums', items: [tagAlbum], next_cursor: null, total: 1 });
    if (path.startsWith('/api/me/permissions')) return Promise.resolve({ ok: true, user_id: 'u1', role_id: 'r', permissions: perms });
    return Promise.resolve({ ok: true });
  });
});
afterEach(() => { if (root) act(() => root!.unmount()); container?.remove(); root = null; container = null; });

const flush = async () => { for (let i = 0; i < 3; i++) { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); } };
async function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/music/albums']}><Routes><Route path="/music/albums" element={<AlbumsPage />} /></Routes></MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

describe('Albums page', () => {
  it('albums page shows both sections', async () => {
    await mount();
    const mine = container!.querySelector('[data-section="your-albums"]')!;
    const tags = container!.querySelector('[data-section="tag-albums"]')!;
    expect(mine.textContent).toContain('Your albums');
    expect(tags.textContent).toContain('From your song tags');
    // Your albums comes first.
    expect(mine.compareDocumentPosition(tags) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const card = mine.querySelector('[data-list-card="ml_a"]')!;
    expect(card.textContent).toContain('Night Drive');
    expect(card.textContent).toContain('The Lamps');
    expect(card.textContent).toContain('EP · 2026 · 4 songs');
    expect(card.querySelector('[data-tag="private"]')).not.toBeNull();
    // The chosen cover is an image: normal thumbnail path, no noraw.
    expect(card.querySelector('img')!.getAttribute('src')).not.toContain('noraw');
    const tag = tags.querySelector('[data-tag-album="lamps|night"]')!;
    expect(tag.textContent).toContain('Tagged Album');
    expect(tag.textContent).toContain('2019 · 9 songs');
    expect(tag.getAttribute('href')).toBe('/music/albums/tags/lamps%7Cnight');
  });

  it('opens the New album dialog', async () => {
    await mount();
    await act(async () => { (container!.querySelector('[data-testid="new-album"]') as HTMLElement).click(); });
    expect(document.body.querySelector('[data-testid="album-dialog"]')).not.toBeNull();
  });

  it('disables New album without the create folders permission', async () => {
    perms = { create_folders: false };
    await mount();
    expect((container!.querySelector('[data-testid="new-album"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('tag albums page through next_cursor with Load more', async () => {
    const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ ...tagAlbum, key: `k${from + i}`, album: `A${from + i}` }));
    apiMock.mockImplementation((p: unknown) => {
      const path = String(p);
      if (path.startsWith('/api/music/lists?')) return Promise.resolve({ ok: true, lists: [] });
      if (path.startsWith('/api/music/library?')) {
        return Promise.resolve(path.includes('cursor=100')
          ? { ok: true, view: 'albums', items: page(100, 20), next_cursor: null, total: 120 }
          : { ok: true, view: 'albums', items: page(0, 100), next_cursor: '100', total: 120 });
      }
      if (path.startsWith('/api/me/permissions')) return Promise.resolve({ ok: true, user_id: 'u1', role_id: 'r', permissions: perms });
      return Promise.resolve({ ok: true });
    });
    await mount();
    expect(container!.querySelectorAll('[data-tag-album]')).toHaveLength(100);
    const more = container!.querySelector<HTMLElement>('[data-testid="more-tag-albums"]')!;
    expect(more).not.toBeNull();
    await act(async () => { more.click(); });
    await flush();
    expect(container!.querySelectorAll('[data-tag-album]')).toHaveLength(120);
    expect(container!.querySelector('[data-testid="more-tag-albums"]')).toBeNull();
    const calls = apiMock.mock.calls.map((x) => String(x[0])).filter((x) => x.startsWith('/api/music/library?'));
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain('cursor=100');
  });
});
