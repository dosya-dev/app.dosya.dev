import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

vi.mock('maplibre-gl', () => {
  class Map {
    constructor() {
      // A browser that cannot create a WebGL context: maplibre throws here.
      if ((globalThis as { __mapThrows?: boolean }).__mapThrows) throw new Error('{"statusMessage":"Could not create a WebGL context"}');
    }
    on() { return this; }
    once() { return this; }
    addControl() { return this; }
    removeControl() { return this; }
    remove() {}
    resize() {}
    setStyle() {}
    loaded() { return false; }
    getZoom() { return 1; }
    getBounds() { return { getWest: () => -180, getSouth: () => -90, getEast: () => 180, getNorth: () => 90 }; }
    fitBounds() {}
  }
  class Marker { setLngLat() { return this; } addTo() { return this; } remove() {} }
  class NavigationControl {}
  const lib = { Map, Marker, NavigationControl, addProtocol: () => {} };
  return { default: lib, ...lib };
});
vi.mock('pmtiles', () => ({ Protocol: class { tile = () => {}; } }));
vi.mock('@/lib/map-style', () => ({
  buildMapStyle: () => ({}),
  checkBasemapAvailable: async () => false,
}));
vi.mock('@/components/files-sidebar', () => ({ FilesSidebar: () => null }));
vi.mock('@/components/map-filter-panel', () => ({ MapFilterPanel: () => null }));
vi.mock('@/components/file-viewer', () => ({ FileViewer: () => null }));

const fetchMapPins = vi.fn();
vi.mock('@/lib/map-pins', () => ({ fetchMapPins: (...a: unknown[]) => fetchMapPins(...a) }));

const { default: MapPage } = await import('./map');
const { useWorkspace } = await import('@/stores/workspace');
const { ApiError } = await import('@/api/client');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  useWorkspace.setState({ activeId: 'ws_1' });
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  fetchMapPins.mockReset();
});

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe('MapPage: a failed pin load', () => {
  it('shows the error, not "No geotagged photos yet", and Try again refetches', async () => {
    fetchMapPins.mockRejectedValueOnce(new ApiError(500, JSON.stringify({ error: 'Pins are unavailable' })));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root!.render(<MemoryRouter><MapPage /></MemoryRouter>); });
    await flush();
    expect(container.querySelector('[data-testid="error-state"]')).not.toBeNull();
    expect(container.textContent).toContain('Pins are unavailable');
    expect(container.textContent).not.toContain('No geotagged photos yet');

    fetchMapPins.mockResolvedValueOnce({ ok: true, pins: [], counts: { gps: 0, approximate: 0, pending: 0 } });
    const retry = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'))!;
    await act(async () => { retry.click(); });
    await flush();
    expect(fetchMapPins).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(container.textContent).toContain('No geotagged photos yet');
  });
});

describe('MapPage: no WebGL', () => {
  it('explains the map cannot be shown instead of crashing the page', async () => {
    (globalThis as { __mapThrows?: boolean }).__mapThrows = true;
    try {
      fetchMapPins.mockResolvedValue({ ok: true, pins: [], counts: { gps: 0, approximate: 0, pending: 0 } });
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
      await act(async () => { root!.render(<MemoryRouter><MapPage /></MemoryRouter>); });
      await flush();
      expect(container.textContent).toContain("The map can't be shown here");
      expect(container.textContent).toContain('hardware acceleration');
      expect(container.textContent).not.toContain('No geotagged photos yet');
    } finally {
      (globalThis as { __mapThrows?: boolean }).__mapThrows = false;
    }
  });
});
