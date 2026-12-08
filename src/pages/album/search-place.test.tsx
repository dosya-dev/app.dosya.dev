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
vi.mock('@/components/file-viewer', () => ({ FileViewer: () => <div data-testid="viewer" /> }));
vi.mock('@/components/video-poster', () => ({ VideoPoster: () => null }));
vi.mock('@/components/file-preview-image', () => ({ FilePreviewImage: () => <span /> }));

const { default: SearchPlacePage, monthGroupsOf } = await import('./search-place');
const { ApiError } = await import('@/api/client');
const { useWorkspace } = await import('@/stores/workspace');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const utc = (s: string) => Math.floor(Date.parse(`${s}T12:00:00Z`) / 1000);
const photo = (id: string, day: string, archived = false) => ({
  id, name: `${id}.jpg`, size_bytes: 1000, mime_type: 'image/jpeg', folder_id: null, created_at: utc(day), updated_at: utc(day),
  current_version: 1, lock_mode: null, taken_at: utc(day), taken_is_wall_clock: true, archived,
});
const PLACE = { key: '42', name: 'Kaş', country_code: 'TR', country: 'Türkiye' };

let answer: (cursor: string | null) => unknown;
let root: Root | null = null;
let container: HTMLDivElement | null = null;
const placeCalls = () => apiMock.mock.calls.map((c) => c[0] as string).filter((p) => p.startsWith('/api/albums/search/place?'));
const paramsOf = (path: string) => new URLSearchParams(path.split('?')[1]);

beforeEach(() => {
  useWorkspace.setState({ activeId: 'ws_1' });
  answer = (cursor) => (cursor
    ? { ok: true, place: PLACE, items: [photo('b', '2025-07-01'), photo('c', '2025-06-20', true)], next_cursor: null, truncated: false }
    : { ok: true, place: PLACE, items: [photo('a', '2025-07-12'), photo('b', '2025-07-01')], next_cursor: 'o2', truncated: false });
  apiMock.mockReset();
  apiMock.mockImplementation((p: string) => {
    if (p.startsWith('/api/albums/search/place?')) {
      try { return Promise.resolve(answer(paramsOf(p).get('cursor'))); } catch (e) { return Promise.reject(e); }
    }
    if (p.startsWith('/api/favourites')) return Promise.resolve({ ok: true, file_ids: [], files: [] });
    return Promise.resolve({ ok: true });
  });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
});

const flush = async () => {
  for (let i = 0; i < 4; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => { for (let j = 0; j < 10; j++) await Promise.resolve(); });
  }
};

async function mount(key = '42', search = '') {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[`/album/search/place/${encodeURIComponent(key)}${search}`]}>
          <Routes>
            <Route path="/album/search/place/:key" element={<SearchPlacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

const q = (sel: string) => container!.querySelector<HTMLElement>(sel);
const tiles = () => [...container!.querySelectorAll('[data-testid^="photo-"]')].map((e) => e.getAttribute('data-testid')!.slice('photo-'.length));
const moreButton = () => [...container!.querySelectorAll('button')].find((b) => b.textContent === 'Load more') ?? null;

describe('Album search place page', () => {
  it('asks for the place by key with the workspace and the zone', async () => {
    await mount('cc:TR');
    const params = paramsOf(placeCalls()[0]);
    expect(params.get('workspace_id')).toBe('ws_1');
    expect(params.get('key')).toBe('cc:TR');
    expect(params.get('tz_offset')).not.toBeNull();
    expect(params.get('cursor')).toBeNull();
  });

  it('lists the photos by month under the place name, loads more and drops repeats', async () => {
    await mount();
    expect(q('h1')?.textContent).toBe('Kaş');
    expect(container!.textContent).toContain('Türkiye');
    expect(tiles()).toEqual(['a', 'b']);
    await act(async () => { moreButton()!.click(); });
    await flush();
    expect(paramsOf(placeCalls()[1]).get('cursor')).toBe('o2');
    expect(tiles()).toEqual(['a', 'b', 'c']);
    expect(moreButton()).toBeNull();
    expect(q('[data-testid="photo-c"] [data-testid="archived-badge"]')).not.toBeNull();
    expect(q('[data-testid="photo-a"] [data-testid="archived-badge"]')).toBeNull();
    expect([...container!.querySelectorAll('section[data-month]')].map((s) => s.getAttribute('data-month'))).toEqual(['2025-07', '2025-06']);
  });

  it('shows a calm try-again state on a 429', async () => {
    answer = () => { throw new ApiError(429, JSON.stringify({ error: 'rate_limited' })); };
    await mount();
    expect(q('[data-testid="place-error"]')?.textContent).toContain("We couldn't search right now. Try again.");
  });

  it('links back to Photos', async () => {
    await mount();
    expect(q('[data-testid="back-to-photos"]')?.getAttribute('href')).toBe('/album/photos');
  });

  it('links back to Photos with the search that opened the page', async () => {
    await mount('42', '?q=ka%C5%9F%202024');
    expect(q('[data-testid="back-to-photos"]')?.getAttribute('href')).toBe('/album/photos?q=ka%C5%9F+2024');
  });

  it.each(['album_not_enabled', 'album_search_not_enabled'])('a 404 %s says Album is not available, asked once', async (error) => {
    answer = () => { throw new ApiError(404, JSON.stringify({ error })); };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    // Retries on, as in the app: the not-available 404 must not be retried.
    const qc = new QueryClient({ defaultOptions: { queries: { retry: 3, retryDelay: 0 } } });
    await act(async () => {
      root!.render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/album/search/place/42']}>
            <Routes><Route path="/album/search/place/:key" element={<SearchPlacePage />} /></Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await flush();
    await flush();
    expect(container.textContent).toContain('Album is not available in this workspace');
    expect(placeCalls()).toHaveLength(1);
  });

  it('monthGroupsOf groups consecutive months with their loaded counts', () => {
    const g = monthGroupsOf([photo('a', '2025-07-12'), photo('b', '2025-07-01'), photo('c', '2025-06-20')] as never);
    expect(g.map((m) => [m.key, m.count])).toEqual([['2025-07', 2], ['2025-06', 1]]);
  });
});
