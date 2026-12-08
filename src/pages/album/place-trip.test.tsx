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
const viewerProps = vi.fn();
vi.mock('@/components/file-viewer', () => ({
  FileViewer: (props: Record<string, unknown>) => { viewerProps(props); return <div data-testid="viewer" />; },
}));
vi.mock('@/components/video-poster', () => ({ VideoPoster: () => null }));
vi.mock('@/components/file-preview-image', () => ({ FilePreviewImage: () => <span /> }));
// jsdom has no WebGL: the map is a stand-in that shows the stops it was given.
const routeProps = vi.fn();
vi.mock('@/components/album/trip-route-map', () => ({
  TripRouteMap: (props: { stops: { name: string }[] }) => { routeProps(props); return <div data-testid="route-map">{props.stops.map((s) => s.name).join(' > ')}</div>; },
}));

const { default: PlaceTripPage } = await import('./place-trip');
const { ApiError } = await import('@/api/client');
const { useWorkspace } = await import('@/stores/workspace');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const utc = (s: string) => Math.floor(Date.parse(`${s}T12:00:00Z`) / 1000);
const photo = (id: string, day: string) => ({
  id, name: `${id}.jpg`, size_bytes: 1000, mime_type: 'image/jpeg', folder_id: 'fo_1', created_at: utc(day), updated_at: utc(day),
  current_version: 1, lock_mode: null, taken_at: utc(day), taken_is_wall_clock: true,
});

const TRIP = {
  id: '100-200', from: utc('2025-07-12'), to: utc('2025-07-20'), from_day: '2025-07-12', to_day: '2025-07-20', count: 3,
  title_places: ['Kaş', 'Fethiye'], extra_places: 0, cover_file_ids: ['a'],
  places: [],
};
const SECTIONS = [
  { key: 'kas', name: 'Kaş', country_code: 'TR', country: 'Turkey', from: utc('2025-07-12'), to: utc('2025-07-15'), from_day: '2025-07-12', to_day: '2025-07-15', count: 2, items: [photo('a', '2025-07-12'), photo('b', '2025-07-15')] },
  { key: 'fethiye', name: 'Fethiye', country_code: 'TR', country: 'Turkey', from: utc('2025-07-20'), to: utc('2025-07-20'), from_day: '2025-07-20', to_day: '2025-07-20', count: 1, items: [photo('c', '2025-07-20')] },
];

let notFound = false;
let notEnabled = false;
let sections: unknown[] = SECTIONS;
let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  notFound = false;
  notEnabled = false;
  sections = SECTIONS;
  viewerProps.mockReset();
  routeProps.mockReset();
  useWorkspace.setState({ activeId: 'ws_1' });
  apiMock.mockReset();
  apiMock.mockImplementation((p: string) => {
    if (p.startsWith('/api/albums/places/trip?')) {
      if (notEnabled) return Promise.reject(new ApiError(404, JSON.stringify({ error: 'album_not_enabled' })));
      if (notFound) return Promise.reject(new ApiError(404, JSON.stringify({ error: 'Trip not found' })));
      return Promise.resolve({ ok: true, trip: TRIP, sections });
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

async function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/album/places/100-200']}>
          <Routes>
            <Route path="/album/places/:tripId" element={<PlaceTripPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

const q = (sel: string) => container!.querySelector<HTMLElement>(sel);

describe('Album Places trip', () => {
  it('asks for the trip by id with the workspace and the zone', async () => {
    await mount();
    const path = apiMock.mock.calls.map((c) => c[0] as string).find((p) => p.startsWith('/api/albums/places/trip?'))!;
    const params = new URLSearchParams(path.split('?')[1]);
    expect(params.get('workspace_id')).toBe('ws_1');
    expect(params.get('id')).toBe('100-200');
    expect(params.has('tz_offset')).toBe(true);
  });

  it('shows the header, a back link and one section per place with its tiles', async () => {
    await mount();
    expect(q('a[data-testid="back-to-places"]')!.getAttribute('href')).toBe('/album/places');
    expect(q('h1')!.textContent).toBe('Kaş · Fethiye');
    expect(container!.textContent).toMatch(/Jul 12\s?[–-]\s?20, 2025/);
    const sections = [...container!.querySelectorAll<HTMLElement>('[data-place-section]')];
    expect(sections.map((s) => s.querySelector('h2')!.textContent!.replace(/\s/g, ' '))).toEqual(['Kaş · Jul 12 – 15', 'Fethiye · Jul 20']);
    expect(sections[0].querySelectorAll('[data-testid^="photo-"]')).toHaveLength(2);
    expect(sections[1].querySelectorAll('[data-testid^="photo-"]')).toHaveLength(1);
  });

  it('opens the viewer on a tile with every photo of the trip for prev and next', async () => {
    await mount();
    expect(q('[data-testid="viewer"]')).toBeNull();
    await act(async () => { q('[data-testid="photo-b"]')!.click(); });
    await flush();
    expect(q('[data-testid="viewer"]')).not.toBeNull();
    const props = viewerProps.mock.calls.at(-1)![0] as { file: { id: string }; files: { id: string }[] };
    expect(props.file.id).toBe('b');
    expect(props.files.map((f) => f.id)).toEqual(['a', 'b', 'c']);
  });

  it('says so when the trip is gone', async () => {
    notFound = true;
    await mount();
    expect(container!.textContent).toContain('This trip is no longer here');
    expect(q('a[data-testid="back-to-places"]')).not.toBeNull();
  });

  it('shows Album as not available (not "trip has changed") on 404 album_not_enabled', async () => {
    notEnabled = true;
    await mount();
    expect(container!.textContent).toContain('Album is not available in this workspace');
    expect(container!.textContent).not.toContain('This trip is no longer here');
  });

  it('names the unnamed place section in the app language', async () => {
    sections = [{ ...SECTIONS[0], key: 'unknown', name: 'Unnamed place', country_code: null, country: null }];
    await mount();
    const h2 = container!.querySelector('[data-place-section="unknown"] h2')!;
    expect(h2.textContent!.replace(/\s/g, ' ')).toBe('Unnamed place · Jul 12 – 15');
  });

  it('maps the places in route order and numbers each section to match', async () => {
    sections = [
      { ...SECTIONS[0], latitude: 36.2, longitude: 29.64 },
      { ...SECTIONS[1], latitude: 36.62, longitude: 29.12 },
    ];
    await mount();
    expect(q('[data-testid="route-map"]')!.textContent).toBe('Kaş > Fethiye');
    const stops = (routeProps.mock.calls.at(-1)![0] as { stops: unknown[] }).stops;
    expect(stops).toEqual([
      { name: 'Kaş', detail: expect.stringMatching(/Jul 12\s?[–-]\s?15/), latitude: 36.2, longitude: 29.64 },
      { name: 'Fethiye', detail: 'Jul 20', latitude: 36.62, longitude: 29.12 },
    ]);
    const markers = [...container!.querySelectorAll('[data-place-section] [data-marker]')].map((m) => m.textContent);
    expect(markers).toEqual(['1', '2']);
  });

  it('leaves the map and the numbers off when a section has no point (an older API)', async () => {
    await mount();
    expect(q('[data-testid="route-map"]')).toBeNull();
    expect(container!.querySelector('[data-marker]')).toBeNull();
  });
});
