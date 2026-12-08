import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
vi.mock('@/components/file-preview-image', () => ({
  FilePreviewImage: (p: { fileId: string }) => <span data-testid="cover" data-file-id={p.fileId} />,
}));

// jsdom has no WebGL: the corner map is a stand-in that shows the stops it was given.
vi.mock('@/components/album/trip-mini-map', () => ({
  TripMiniMap: (p: { stops: { name: string }[] }) => <span data-testid="mini-map">{p.stops.map((s) => s.name).join(' > ')}</span>,
}));

const { default: PlacesPage, tripTitle, placeName, tripRange, sectionRange } = await import('./places');
const { useWorkspace } = await import('@/stores/workspace');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const utc = (s: string) => Math.floor(Date.parse(`${s}T12:00:00Z`) / 1000);

const trip = (id: string, over: Record<string, unknown> = {}) => ({
  id, from: utc('2025-07-12'), to: utc('2025-07-20'), from_day: '2025-07-12', to_day: '2025-07-20', count: 24,
  title_places: ['Kaş', 'Kalkan', 'Fethiye'], extra_places: 2,
  cover_file_ids: ['c1', 'c2', 'c3', 'c4'],
  places: [{ key: 'kas', name: 'Kaş', country_code: 'TR', country: 'Turkey', count: 10 }],
  stops: [
    { key: 'kas', name: 'Kaş', count: 10, latitude: 36.2, longitude: 29.64 },
    { key: 'kalkan', name: 'Kalkan', count: 8, latitude: 36.27, longitude: 29.41 },
    { key: 'fethiye', name: 'Fethiye', count: 6, latitude: 36.62, longitude: 29.12 },
  ],
  ...over,
});

let trips: unknown[] = [];
let truncated = false;
let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  truncated = false;
  trips = [
    trip('100-200'),
    trip('300-400', { title_places: ['Lisbon'], extra_places: 0, cover_file_ids: ['solo'], count: 1, from: utc('2025-12-28'), to: utc('2026-01-03'), from_day: '2025-12-28', to_day: '2026-01-03' }),
  ];
  useWorkspace.setState({ activeId: 'ws_1' });
  apiMock.mockReset();
  apiMock.mockImplementation((p: string) => {
    if (p.startsWith('/api/albums/places?')) return Promise.resolve({ ok: true, trips, truncated });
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
        <MemoryRouter initialEntries={['/album/places']}>
          <PlacesPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

const cards = () => [...container!.querySelectorAll<HTMLAnchorElement>('[data-trip]')];

describe('country-only places', () => {
  const places = [{ key: 'IS', name: 'Iceland', country_code: 'IS', country: 'Iceland', count: 3 }, { key: 'TR:Kaş', name: 'Kaş', country_code: 'TR', country: 'Türkiye', count: 2 }];
  it('reads the country in the app language in the title and the section heading', () => {
    const trip = { title_places: ['Iceland', 'Kaş'], extra_places: 0, places };
    expect(tripTitle(trip, 'Unnamed', 'tr')).toBe('İzlanda · Kaş');
    expect(tripTitle(trip, 'Unnamed', 'en')).toBe('Iceland · Kaş');
    expect(placeName(places[0], 'Unnamed', 'tr')).toBe('İzlanda');
    expect(placeName(places[0], 'Unnamed', 'en')).toBe('Iceland');
    expect(placeName(places[1], 'Unnamed', 'tr')).toBe('Kaş');
  });
});

describe('Places helpers', () => {
  it('joins up to three place names and adds +N for the rest', () => {
    expect(tripTitle({ title_places: ['Kaş', 'Kalkan', 'Fethiye'], extra_places: 2, places: [] }, 'Unnamed')).toBe('Kaş · Kalkan · Fethiye +2');
    expect(tripTitle({ title_places: ['Lisbon'], extra_places: 0, places: [] }, 'Unnamed')).toBe('Lisbon');
  });

  it('shows the translated label for the unnamed place (key unknown)', () => {
    const places = [{ key: 'unknown', name: 'Unnamed place', country_code: null, country: null, count: 3 }];
    expect(tripTitle({ title_places: ['Unnamed place'], extra_places: 0, places }, 'Ort ohne Namen')).toBe('Ort ohne Namen');
    expect(placeName({ key: 'unknown', name: 'Unnamed place' }, 'Ort ohne Namen')).toBe('Ort ohne Namen');
    expect(placeName({ key: 'TR:Kaş', name: 'Kaş' }, 'Ort ohne Namen')).toBe('Kaş');
  });

  it('formats a trip range in the app language, with the year once or twice', () => {
    expect(tripRange('2025-07-12', '2025-07-20')).toMatch(/^Jul 12\s?[–-]\s?20, 2025$/);
    // ICU may put thin spaces around the dash.
    expect(tripRange('2025-12-28', '2026-01-03')).toMatch(/^Dec 28, 2025\s–\sJan 3, 2026$/);
    expect(tripRange('2025-07-12', '2025-07-12')).toBe('Jul 12, 2025');
  });

  it('formats a section range without the year', () => {
    expect(sectionRange('2025-07-12', '2025-07-15')).toMatch(/^Jul 12\s?[–-]\s?15$/);
  });
});

describe('Album Places', () => {
  it('asks for the trips with the workspace and the viewer zone', async () => {
    await mount();
    const path = apiMock.mock.calls.map((c) => c[0] as string).find((p) => p.startsWith('/api/albums/places?'))!;
    const params = new URLSearchParams(path.split('?')[1]);
    expect(params.get('workspace_id')).toBe('ws_1');
    expect(params.get('tz_offset')).toBe(String(-new Date().getTimezoneOffset()));
  });

  it('draws one card per trip with collage, title, range and count, linking to the trip', async () => {
    await mount();
    expect(cards()).toHaveLength(2);
    const [a, b] = cards();
    expect(a.getAttribute('href')).toBe('/album/places/100-200');
    expect(a.textContent).toContain('Kaş · Kalkan · Fethiye +2');
    expect(a.textContent).toMatch(/Jul 12\s?[–-]\s?20, 2025/);
    expect(a.textContent).toContain('24 photos');
    expect([...a.querySelectorAll('[data-testid="cover"]')].map((c) => c.getAttribute('data-file-id'))).toEqual(['c1', 'c2', 'c3', 'c4']);
    expect(b.textContent).toContain('Lisbon');
    expect(b.textContent).toMatch(/Dec 28, 2025\s–\sJan 3, 2026/);
    expect(b.textContent).toContain('1 photo');
    expect(b.querySelectorAll('[data-testid="cover"]')).toHaveLength(1);
  });

  it('puts the route map of the trip stops, in route order, in each card', async () => {
    trips = [trip('100-200'), trip('300-400', { stops: undefined })];
    await mount();
    const [a, b] = cards();
    expect(a.querySelector('[data-testid="mini-map"]')!.textContent).toBe('Kaş > Kalkan > Fethiye');
    // An older API sent no stops: the card gets an empty route, which draws nothing.
    expect(b.querySelector('[data-testid="mini-map"]')!.textContent).toBe('');
  });

  it('says only the newest 20,000 are shown when the server truncated the list', async () => {
    await mount();
    expect(container!.querySelector('[data-testid="places-truncated"]')).toBeNull();
    if (root) act(() => root!.unmount());
    container?.remove();
    truncated = true;
    await mount();
    expect(container!.querySelector('[data-testid="places-truncated"]')!.textContent).toBe('Showing your newest 20,000 photos with a place.');
  });

  it('titles an all-unnamed trip with the translated label', async () => {
    trips = [trip('1-2', { title_places: ['Unnamed place'], extra_places: 0, places: [{ key: 'unknown', name: 'Unnamed place', country_code: null, country: null, count: 1 }] })];
    await mount();
    expect(cards()[0].textContent).toContain('Unnamed place');
  });

  it('shows the empty state when there are no trips', async () => {
    trips = [];
    await mount();
    expect(cards()).toHaveLength(0);
    expect(container!.textContent).toContain('No trips yet');
  });
});
