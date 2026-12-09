import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { API_BASE } from '@/api/client';
import { encodeCitiesBin } from '@/lib/places-core.generated';
import { __resetPlaceIndex, loadPlaceIndex } from './places';

/** A one-town list: Kadıköy at 40.99, 29.03. */
function citiesBin(): Uint8Array {
  return encodeCitiesBin({
    count: 1,
    names: ['Kadıköy'],
    coords: new Int32Array([409900, 290300]),
    countryCodes: 'TR',
    popTiers: '5',
    bigCities: [],
    countries: { TR: 'Turkey' },
  });
}

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  __resetPlaceIndex();
  fetchSpy = vi.fn(async () => new Response(citiesBin() as BodyInit, { status: 200 }));
  vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => vi.unstubAllGlobals());

describe('loadPlaceIndex', () => {
  it('fetches exactly /api/places/cities.bin with no query and no credentials', async () => {
    const idx = await loadPlaceIndex();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE}/api/places/cities.bin`);
    expect(url).not.toContain('?');
    expect(init.credentials).toBe('omit');
    expect(init.body).toBeUndefined();
    expect(idx.nearestPlace(40.99, 29.03)?.name).toBe('Kadıköy');
  });

  it('memoises, and a failure clears the memo', async () => {
    await loadPlaceIndex();
    await loadPlaceIndex();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    __resetPlaceIndex();
    fetchSpy.mockResolvedValueOnce(new Response('', { status: 503 }));
    await expect(loadPlaceIndex()).rejects.toThrow(/503/);
    await expect(loadPlaceIndex()).resolves.toBeTruthy();
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });
});
