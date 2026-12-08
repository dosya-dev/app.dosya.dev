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
vi.mock('@/components/video-poster', () => ({ VideoPoster: () => null }));
vi.mock('@/components/file-preview-image', () => ({ FilePreviewImage: () => <span /> }));
// jsdom has no WebGL: the map is a stand-in that shows the stops it was given.
vi.mock('@/components/album/trip-route-map', () => ({
  TripRouteMap: (props: { stops: { name: string }[] }) => <div data-testid="route-map">{props.stops.map((s) => s.name).join(' > ')}</div>,
}));

const { TripBody } = await import('./trip-body');
const { useWorkspace } = await import('@/stores/workspace');
type Props = import('./types').AlbumBodyProps;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const utc = (s: string) => Math.floor(Date.parse(`${s}T12:00:00Z`) / 1000);
const photo = (id: string, day: string) => ({
  id, name: `${id}.jpg`, size_bytes: 1000, mime_type: 'image/jpeg', folder_id: 'fo_1', created_at: utc(day), updated_at: utc(day),
  current_version: 1, lock_mode: null, taken_at: utc(day), taken_is_wall_clock: true,
});
// The album places API sends no from/to on a section.
const SECTIONS = [
  { key: 'kas', name: 'Kaş', country_code: 'TR', country: 'Turkey', latitude: 36.2, longitude: 29.6, from_day: '2025-07-12', to_day: '2025-07-15', count: 2, items: [photo('a', '2025-07-12'), photo('b', '2025-07-15')] },
  { key: 'fethiye', name: 'Fethiye', country_code: 'TR', country: 'Turkey', latitude: 36.6, longitude: 29.1, from_day: '2025-07-20', to_day: '2025-07-20', count: 1, items: [photo('c', '2025-07-20')] },
];

let places: { sections: unknown[]; no_location: unknown[]; truncated?: boolean };
let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  places = { sections: SECTIONS, no_location: [photo('n1', '2025-06-01')] };
  useWorkspace.setState({ activeId: 'ws_1' });
  apiMock.mockReset();
  apiMock.mockImplementation((p: string) => {
    if (p.startsWith('/api/albums/alb_1/places?')) return Promise.resolve({ ok: true, ...places });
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

async function mount(over: Partial<Props> = {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const props: Props = {
    albumId: 'alb_1', items: {} as Props['items'], selected: new Set(), selectable: true, favourites: new Set(), activeId: null,
    onOpen: vi.fn(), onToggleSelect: vi.fn(), onSelectMany: vi.fn(), onFavourite: vi.fn(), onContextMenu: vi.fn(), ...over,
  };
  await act(async () => {
    root!.render(
      <QueryClientProvider client={qc}>
        <MemoryRouter><TripBody {...props} /></MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
  return props;
}

const q = (sel: string) => document.body.querySelector<HTMLElement>(sel);
const headings = () => [...document.body.querySelectorAll('[data-testid="album-timeline"] h2')].map((h) => ({
  text: h.textContent, marker: h.querySelector('[data-marker]')?.textContent ?? null,
}));

describe('TripBody', () => {
  it('draws the route map with stops in route order, numbered sections, then No location last with its photos', async () => {
    const onFilesChange = vi.fn();
    await mount({ onFilesChange });
    expect(q('[data-testid="route-map"]')!.textContent).toBe('Kaş > Fethiye');
    const hs = headings();
    expect(hs).toHaveLength(3);
    expect(hs[0].marker).toBe('1');
    expect(hs[0].text).toContain('Kaş');
    expect(hs[1].marker).toBe('2');
    expect(hs[1].text).toContain('Fethiye');
    expect(hs[2].marker).toBeNull();
    expect(hs[2].text).toBe('No location');
    const noLoc = q('[data-trip-section="no-location"]')!;
    expect(noLoc.querySelector('[data-testid="photo-n1"]')).not.toBeNull();
    // What the viewer and the menu walk: section items in route order, then no-location.
    expect(onFilesChange.mock.calls.at(-1)![0].map((f: { id: string }) => f.id)).toEqual(['a', 'b', 'c', 'n1']);
  });

  it('with no geotagged photo: no map, every photo under No location, nothing dropped', async () => {
    places = { sections: [], no_location: [photo('n1', '2025-06-01'), photo('n2', '2025-06-02')] };
    const onFilesChange = vi.fn();
    await mount({ onFilesChange });
    expect(q('[data-testid="route-map"]')).toBeNull();
    const hs = headings();
    expect(hs).toEqual([{ text: 'No location', marker: null }]);
    expect(q('[data-testid="photo-n1"]')).not.toBeNull();
    expect(q('[data-testid="photo-n2"]')).not.toBeNull();
    expect(onFilesChange.mock.calls.at(-1)![0].map((f: { id: string }) => f.id)).toEqual(['n1', 'n2']);
  });

  it('shows no No location heading when every photo has a place', async () => {
    places = { sections: SECTIONS, no_location: [] };
    await mount();
    expect(headings().map((h) => h.marker)).toEqual(['1', '2']);
    expect(q('[data-trip-section="no-location"]')).toBeNull();
  });

  it('an empty album shows the empty state', async () => {
    places = { sections: [], no_location: [] };
    await mount();
    expect(q('[data-testid="album-timeline"]')).toBeNull();
    expect(q('[data-testid="route-map"]')).toBeNull();
    expect(document.body.textContent).not.toContain('No location');
  });
});
