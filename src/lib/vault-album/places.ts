/**
 * Town names for Vault trips, worked out on this device (B3).
 *
 * The one network call Album-in-Vault makes: the public city list, fetched
 * with no cookies and no query string, so the server learns only that this
 * browser downloaded it - never a coordinate, a title or a file id. The
 * lookup itself runs here (the shared places core).
 */
import { API_BASE } from '@/api/client';
import { createPlaceIndex, decodeCitiesBin, type PlaceIndex } from '@/lib/places-core.generated';

export const CITIES_BIN_PATH = '/api/places/cities.bin';

let memo: Promise<PlaceIndex> | null = null;

/** Memoised for the page's lifetime; a failed load clears the memo so the next call tries again. */
export function loadPlaceIndex(): Promise<PlaceIndex> {
  if (!memo) {
    const p = (async () => {
      const res = await fetch(`${API_BASE}${CITIES_BIN_PATH}`, { credentials: 'omit' });
      if (!res.ok) throw new Error(`cities.bin: HTTP ${res.status}`);
      return createPlaceIndex(decodeCitiesBin(new Uint8Array(await res.arrayBuffer())));
    })();
    memo = p;
    p.catch(() => {
      if (memo === p) memo = null;
    });
  }
  return memo;
}

/** Test seam: forget the memoised index. */
export function __resetPlaceIndex(): void {
  memo = null;
}
