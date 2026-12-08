import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
vi.mock('@/components/file-viewer', () => ({
  FileViewer: (p: { archiveMode?: string }) => <div data-testid="viewer" data-archive-mode={p.archiveMode ?? 'default'} />,
}));
vi.mock('@/components/video-poster', () => ({ VideoPoster: () => null }));
vi.mock('@/components/file-preview-image', () => ({ FilePreviewImage: () => <span /> }));
vi.mock('@/lib/personas-device/engine-host', () => import('@/lib/personas-device/__fixtures__/fake-host'));

const { PhotoSearch, SEARCH_DEBOUNCE_MS } = await import('./photo-search');
const { default: SearchPlacePage } = await import('@/pages/album/search-place');
const { fakeHost, card } = await import('@/lib/personas-device/__fixtures__/fake-host');
const { ApiError } = await import('@/api/client');
const { useWorkspace } = await import('@/stores/workspace');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const DAY = 1749895200;
const photo = (id: string, extra: Record<string, unknown> = {}) => ({
  id, name: `${id}.jpg`, size_bytes: 1000, mime_type: 'image/jpeg', folder_id: null, created_at: DAY, updated_at: DAY,
  current_version: 1, lock_mode: null, taken_at: DAY, taken_is_wall_clock: true, archived: false, match: 'meta', ...extra,
});
const NOT_ASKED = { available: false, partial: false, indexing_pending: 0, reason: null, can_enable: false };
const page = (over: Record<string, unknown> = {}) => ({ ok: true, places: [], albums: [], items: [photo('a')], next_cursor: null, content: NOT_ASKED, ...over });

let searchAnswer: (path: string) => unknown;
let root: Root | null = null;
let container: HTMLDivElement | null = null;

const searchCalls = () => apiMock.mock.calls.map((c) => c[0] as string).filter((p) => p.startsWith('/api/albums/search?'));
const paramsOf = (path: string) => new URLSearchParams(path.split('?')[1]);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  useWorkspace.setState({ activeId: 'ws_1' });
  fakeHost.reset();
  searchAnswer = () => page();
  apiMock.mockReset();
  apiMock.mockImplementation((p: string) => {
    if (p.startsWith('/api/albums/search')) return Promise.resolve(searchAnswer(p));
    if (p.startsWith('/api/favourites')) return Promise.resolve({ ok: true, file_ids: [], files: [] });
    return Promise.resolve({ ok: true });
  });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  vi.useRealTimers();
});

const flush = async () => {
  for (let i = 0; i < 4; i++) {
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await act(async () => { for (let j = 0; j < 10; j++) await Promise.resolve(); });
  }
};
const advance = async (ms: number) => {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  await flush();
};

let loc = '';
function Where() { const l = useLocation(); loc = l.pathname + l.search; return null; }

async function mount(at = '/album/photos') {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[at]}>
          <Where />
          <Link to="/album/photos" data-photos-tab>Photos</Link>
          <Routes>
            <Route path="/album/photos" element={<PhotoSearch wsId="ws_1"><div data-testid="feed" /></PhotoSearch>} />
            <Route path="/album/search/place/:key" element={<SearchPlacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

const q = (sel: string) => container!.querySelector<HTMLElement>(sel);
const input = () => q('input[type="search"]') as HTMLInputElement;
async function type(value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input(), value);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function enter() {
  await act(async () => { input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  await flush();
}
async function click(el: Element | null) {
  expect(el).not.toBeNull();
  await act(async () => { (el as HTMLElement).click(); });
  await flush();
}
const tiles = () => [...container!.querySelectorAll('[data-testid^="photo-"]')].map((e) => e.getAttribute('data-testid')!.slice('photo-'.length));

function withAnna() {
  fakeHost.engine.personas = [card('per_anna', 'Anna Lee')];
  fakeHost.engine.photos.set('per_anna', [
    { file_id: 'a', face_id: 'fa', box: { x: 0, y: 0, w: 1, h: 1 } },
    { file_id: 'c', face_id: 'fc', box: { x: 0, y: 0, w: 1, h: 1 } },
  ]);
}

describe('Album Photos search', () => {
  it('shows the feed until a search runs', async () => {
    await mount();
    expect(q('[data-testid="feed"]')).not.toBeNull();
    expect(input().getAttribute('aria-label')).toBe('Search photos');
    expect(input().placeholder).toBe('Search your photos');
  });

  it('runs once after a 600 ms pause, with the last text', async () => {
    await mount();
    await type('bea');
    await advance(300);
    await type('beach');
    await advance(SEARCH_DEBOUNCE_MS - 1);
    expect(searchCalls()).toHaveLength(0);
    await advance(1);
    expect(searchCalls()).toHaveLength(1);
    expect(paramsOf(searchCalls()[0]).get('q')).toBe('beach');
    await advance(2000);
    expect(searchCalls()).toHaveLength(1);
    expect(q('[data-testid="feed"]')).toBeNull();
    expect(tiles()).toEqual(['a']);
  });

  it('Enter runs once, even under three characters', async () => {
    await mount();
    await type('ab');
    await advance(SEARCH_DEBOUNCE_MS * 2);
    expect(searchCalls()).toHaveLength(0);
    await enter();
    expect(searchCalls()).toHaveLength(1);
    await advance(SEARCH_DEBOUNCE_MS * 2);
    expect(searchCalls()).toHaveLength(1);
  });

  it('a slow first answer never replaces the newer query', async () => {
    let releaseFirst: (v: unknown) => void = () => {};
    searchAnswer = (p) => {
      if (paramsOf(p).get('q') === 'beach') return new Promise((r) => { releaseFirst = r; });
      return page({ items: [photo('new')] });
    };
    await mount();
    await type('beach');
    await enter();
    await type('beach dog');
    await enter();
    expect(tiles()).toEqual(['new']);
    await act(async () => { releaseFirst(page({ items: [photo('old')] })); });
    await flush();
    expect(tiles()).toEqual(['new']);
  });

  it('sends q, from, to, tz_offset and cc only, and keeps the person on the device', async () => {
    withAnna();
    searchAnswer = () => ({ ok: true, items: [photo('a'), photo('b'), photo('c')], content: NOT_ASKED });
    await mount();
    await type('Anna Lee beach 2024');
    await enter();
    const calls = searchCalls();
    expect(calls).toHaveLength(1);
    const params = paramsOf(calls[0]);
    const allowed = ['workspace_id', 'q', 'from', 'to', 'tz_offset', 'cc', 'cursor', 'ids_only'];
    for (const k of params.keys()) expect(allowed).toContain(k);
    expect(params.get('q')).toBe('beach');
    expect(params.get('from')).not.toBeNull();
    expect(params.get('ids_only')).toBe('1');
    expect(calls[0]).not.toMatch(/Anna|per_anna|file_ids/i);
    // Only the persona's photos are kept.
    expect(tiles()).toEqual(['a', 'c']);
  });

  it('a person alone shows their photos and makes no search request', async () => {
    withAnna();
    fakeHost.rows = new Map([
      ['a', { id: 'a', name: 'a.jpg', folder_id: null, taken_at: DAY - 10, mime_type: 'image/jpeg' }],
      ['c', { id: 'c', name: 'c.jpg', folder_id: null, taken_at: DAY, mime_type: 'image/jpeg' }],
    ]);
    await mount();
    await type('Anna Lee');
    await advance(SEARCH_DEBOUNCE_MS);
    expect(searchCalls()).toHaveLength(0);
    expect(tiles()).toEqual(['c', 'a']);
  });

  it('suggests people as the name is typed and picks one', async () => {
    withAnna();
    fakeHost.rows = new Map([['a', { id: 'a', name: 'a.jpg', folder_id: null, taken_at: DAY, mime_type: 'image/jpeg' }]]);
    await mount();
    await type('An');
    expect(q('[data-testid="person-suggestion-per_anna"]')?.textContent).toContain('Anna Lee');
    await click(q('[data-testid="person-suggestion-per_anna"]'));
    expect(input().value).toBe('Anna Lee');
    expect(searchCalls()).toHaveLength(0);
    expect(tiles()).toEqual(['a']);
  });

  it('pages on next_cursor and drops ids already shown', async () => {
    searchAnswer = (p) => (paramsOf(p).get('cursor') === 'c1'
      ? page({ places: [], albums: [], items: [photo('b'), photo('c')], next_cursor: null })
      : page({ items: [photo('a'), photo('b')], next_cursor: 'c1' }));
    await mount();
    await type('beach');
    await enter();
    expect(tiles()).toEqual(['a', 'b']);
    await click([...container!.querySelectorAll('button')].find((b) => b.textContent === 'Load more') ?? null);
    expect(paramsOf(searchCalls()[1]).get('cursor')).toBe('c1');
    expect(tiles()).toEqual(['a', 'b', 'c']);
  });

  it('keeps paging when a page comes back short or empty with a cursor', async () => {
    searchAnswer = (p) => {
      const c = paramsOf(p).get('cursor');
      if (c === 'c1') return page({ items: [], next_cursor: 'c2' });
      if (c === 'c2') return page({ items: [photo('z')], next_cursor: null });
      return page({ items: [photo('a')], next_cursor: 'c1' });
    };
    await mount();
    await type('beach');
    await enter();
    const more = () => [...container!.querySelectorAll('button')].find((b) => b.textContent === 'Load more') ?? null;
    await click(more());
    expect(more()).not.toBeNull();
    await click(more());
    expect(tiles()).toEqual(['a', 'z']);
    expect(more()).toBeNull();
  });

  it('shows the Settings link only when content is off and the viewer can switch it on', async () => {
    searchAnswer = () => page({ content: { ...NOT_ASKED, reason: 'off', can_enable: true } });
    await mount();
    await type('beach');
    await enter();
    const link = q('[data-testid="enable-content"]');
    expect(link?.getAttribute('href')).toBe('/settings#section-ai');
    expect(link?.textContent).toContain("Search what's in your photos");

    for (const content of [{ ...NOT_ASKED, reason: 'off', can_enable: false }, { ...NOT_ASKED, reason: 'not_in_plan', can_enable: false }, { ...NOT_ASKED, reason: 'unavailable', can_enable: false }]) {
      searchAnswer = () => page({ content });
      await type('beach two');
      await enter();
      expect(q('[data-testid="enable-content"]')).toBeNull();
      await type('beach');
    }
  });

  it('says how many photos are still being read', async () => {
    searchAnswer = () => page({ content: { available: true, partial: false, indexing_pending: 7, reason: null, can_enable: false } });
    await mount();
    await type('beach');
    await enter();
    expect(q('[data-testid="still-reading"]')?.textContent).toBe("We're still reading 7 photos, so some results may be missing.");
  });

  it('says nothing matched when there are no items', async () => {
    searchAnswer = () => page({ items: [] });
    await mount();
    await type('zebra');
    await enter();
    expect(container!.textContent).toContain('No photos match “zebra”');
  });

  it('a refusal (429) shows a calm try-again state', async () => {
    searchAnswer = () => Promise.reject(new ApiError(429, JSON.stringify({ error: 'rate_limited' })));
    await mount();
    await type('beach');
    await enter();
    expect(q('[data-testid="search-error"]')?.textContent).toContain("We couldn't search right now. Try again.");
  });

  it('marks archived photos and lists albums', async () => {
    searchAnswer = () => page({
      items: [photo('a', { archived: true }), photo('b')],
      albums: [{ id: 'alb_1', title: 'Beach days', count: 3, cover: null }],
    });
    await mount();
    await type('beach');
    await enter();
    expect(q('[data-testid="photo-a"] [data-testid="archived-badge"]')?.textContent).toContain('Archived');
    expect(q('[data-testid="photo-b"] [data-testid="archived-badge"]')).toBeNull();
    expect(q('[data-testid="search-album-alb_1"]')?.getAttribute('href')).toBe('/album/alb_1');
  });

  it('clearing returns to the feed', async () => {
    await mount();
    await type('beach');
    await enter();
    expect(q('[data-testid="feed"]')).toBeNull();
    await click(q('[aria-label="Clear search"]'));
    expect(q('[data-testid="feed"]')).not.toBeNull();
    expect(input().value).toBe('');
  });

  describe('while Personas has not answered', () => {
    function pendingEngine(): () => void {
      let ready: (v: unknown) => void = () => {};
      fakeHost.engine.status.mockImplementation(() => new Promise((r) => { ready = r; }) as never);
      return () => ready(fakeHost.state.status);
    }

    it("a typed person's name never travels as q (debounce, Enter or chip); ids_only is asked once it answers", async () => {
      withAnna();
      const release = pendingEngine();
      searchAnswer = () => ({ ok: true, items: [photo('a'), photo('b')], content: NOT_ASKED });
      await mount();
      await type('Anna beach');
      await advance(SEARCH_DEBOUNCE_MS);
      await enter();
      expect(searchCalls()).toHaveLength(0);
      await act(async () => { release(); });
      await flush();
      expect(searchCalls()).toHaveLength(1);
      for (const c of apiMock.mock.calls) expect(String(c[0])).not.toMatch(/anna/i);
      expect(paramsOf(searchCalls()[0]).get('ids_only')).toBe('1');
      expect(paramsOf(searchCalls()[0]).get('q')).toBe('beach');
      expect(tiles()).toEqual(['a']);
    });

    it('a query kept on the route waits too', async () => {
      withAnna();
      const release = pendingEngine();
      await mount('/album/photos?q=Anna%20beach');
      expect(searchCalls()).toHaveLength(0);
      await act(async () => { release(); });
      await flush();
      expect(searchCalls()).toHaveLength(1);
      expect(searchCalls()[0]).not.toMatch(/anna/i);
      expect(paramsOf(searchCalls()[0]).get('ids_only')).toBe('1');
    });

    it('clearing the field drops the held query', async () => {
      withAnna();
      const release = pendingEngine();
      await mount();
      await type('Anna beach');
      await enter();
      await click(q('[aria-label="Clear search"]'));
      await act(async () => { release(); });
      await flush();
      expect(searchCalls()).toHaveLength(0);
      expect(q('[data-testid="feed"]')).not.toBeNull();
    });

    it('editing the field drops the held query', async () => {
      withAnna();
      const release = pendingEngine();
      await mount();
      await type('Anna beach');
      await enter();
      await type('be');
      await act(async () => { release(); });
      await flush();
      expect(searchCalls()).toHaveLength(0);
      expect(q('[data-testid="feed"]')).not.toBeNull();
    });

    it('with Personas off the query runs as plain text', async () => {
      withAnna();
      fakeHost.engine.status.mockResolvedValue({ state: 'off' } as never);
      await mount();
      await type('Anna beach');
      await advance(SEARCH_DEBOUNCE_MS);
      expect(searchCalls()).toHaveLength(1);
      expect(paramsOf(searchCalls()[0]).get('q')).toBe('Anna beach');
      expect(paramsOf(searchCalls()[0]).get('ids_only')).toBeNull();
    });
  });

  it('a person alone offers no archive badge or archive action', async () => {
    withAnna();
    fakeHost.rows = new Map([['a', { id: 'a', name: 'a.jpg', folder_id: null, taken_at: DAY, mime_type: 'image/jpeg' }]]);
    await mount();
    await type('Anna Lee');
    await advance(SEARCH_DEBOUNCE_MS);
    expect(tiles()).toEqual(['a']);
    expect(q('[data-testid="photo-a"] [data-testid="archived-badge"]')).toBeNull();
    await click(q('[data-testid="photo-a"] button') ?? q('[data-testid="photo-a"]'));
    expect(q('[data-testid="viewer"]')?.getAttribute('data-archive-mode')).toBe('none');
  });

  it('keeps the query on the route, and it runs once when the page comes back', async () => {
    await mount();
    await type('beach');
    await enter();
    expect(loc).toBe('/album/photos?q=beach');
    await click(q('[aria-label="Clear search"]'));
    expect(loc).toBe('/album/photos');
  });

  it('the Photos tab (the route loses ?q) clears the search', async () => {
    await mount();
    await type('beach');
    await enter();
    expect(tiles()).toEqual(['a']);
    await click(q('[data-photos-tab]'));
    expect(loc).toBe('/album/photos');
    expect(q('[data-testid="feed"]')).not.toBeNull();
    expect(input().value).toBe('');
  });

  it('a query kept on the route runs once on mount', async () => {
    await mount('/album/photos?q=beach');
    expect(input().value).toBe('beach');
    expect(searchCalls()).toHaveLength(1);
    expect(paramsOf(searchCalls()[0]).get('q')).toBe('beach');
    expect(tiles()).toEqual(['a']);
  });

  it('back from a place returns to the search that opened it', async () => {
    searchAnswer = (p) => (p.startsWith('/api/albums/search/place?')
      ? { ok: true, place: { key: 'cc:TR', name: 'Türkiye', country_code: 'TR', country: 'Türkiye' }, items: [photo('p1')], next_cursor: null, truncated: false }
      : page({ places: [{ key: 'cc:TR', name: 'Türkiye', country_code: 'TR', country: 'Türkiye', count: 1, cover_file_id: 'p1' }] }));
    await mount();
    await type('Türkiye');
    await enter();
    await click(q('[data-testid="search-place-cc:TR"]'));
    const back = q('[data-testid="back-to-photos"]');
    expect(back?.getAttribute('href')).toBe(`/album/photos?q=${encodeURIComponent('Türkiye')}`);
    await click(back);
    expect(input().value).toBe('Türkiye');
    expect(q('[data-testid="search-place-cc:TR"]')).not.toBeNull();
    expect(searchCalls()).toHaveLength(2);
  });

  it('a place opens its page, which lists its photos and loads more', async () => {
    searchAnswer = (p) => {
      if (p.startsWith('/api/albums/search/place?')) {
        const cursor = paramsOf(p).get('cursor');
        return {
          ok: true, place: { key: 'cc:TR', name: 'Türkiye', country_code: 'TR', country: 'Türkiye' },
          items: cursor ? [photo('p2'), photo('p3', { archived: true })] : [photo('p1'), photo('p2')],
          next_cursor: cursor ? null : 'o60', truncated: false,
        };
      }
      return page({ places: [{ key: 'cc:TR', name: 'Türkiye', country_code: 'TR', country: 'Türkiye', count: 3, cover_file_id: 'p1' }] });
    };
    await mount();
    await type('Türkiye');
    await enter();
    const link = q('[data-testid="search-place-cc:TR"]');
    expect(link?.getAttribute('href')).toBe(`/album/search/place/cc%3ATR?q=${encodeURIComponent('Türkiye')}`);
    await click(link);
    const placeCalls = () => apiMock.mock.calls.map((c) => c[0] as string).filter((p) => p.startsWith('/api/albums/search/place?'));
    expect(paramsOf(placeCalls()[0]).get('key')).toBe('cc:TR');
    expect(container!.querySelector('h1')?.textContent).toBe('Türkiye');
    expect(tiles()).toEqual(['p1', 'p2']);
    await click([...container!.querySelectorAll('button')].find((b) => b.textContent === 'Load more') ?? null);
    expect(paramsOf(placeCalls()[1]).get('cursor')).toBe('o60');
    expect(tiles()).toEqual(['p1', 'p2', 'p3']);
    expect(q('[data-testid="photo-p3"] [data-testid="archived-badge"]')).not.toBeNull();
  });
});
