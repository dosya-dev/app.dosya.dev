import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const m = vi.hoisted(() => ({ opts: [] as Record<string, unknown>[] }));
vi.mock('maplibre-gl', () => {
  class Map {
    constructor(o: Record<string, unknown>) { m.opts.push(o); }
    on() { return this; }
    addControl() { return this; }
    remove() {}
    getContainer() { return document.createElement('div'); }
  }
  class Marker { setLngLat() { return this; } addTo() { return this; } remove() {} }
  class NavigationControl {}
  const lib = { Map, Marker, NavigationControl, addProtocol: () => {} };
  return { default: lib, ...lib };
});
vi.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}));
vi.mock('pmtiles', () => ({ Protocol: class { tile = () => {}; } }));
vi.mock('@/lib/map-style', () => ({
  buildMapStyle: (dark: boolean, has: boolean) => ({ dark, has, labels: true }),
  buildMapStyleNoLabels: (dark: boolean, has: boolean) => ({ dark, has, labels: false }),
  checkBasemapAvailable: async () => true,
}));

const { TripRouteMap } = await import('./trip-route-map');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let root: Root | null = null;
afterEach(() => { act(() => root?.unmount()); root = null; m.opts.length = 0; document.body.innerHTML = ''; });

describe('TripRouteMap', () => {
  it('draws on the basemap without its text labels', async () => {
    const el = document.createElement('div');
    document.body.append(el);
    root = createRoot(el);
    await act(async () => {
      root!.render(<TripRouteMap stops={[{ name: 'Akureyri', detail: 'Aug 8', latitude: 65.68, longitude: -18.1 }]} />);
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(m.opts[0]).toMatchObject({ style: { labels: false } });
  });
});
