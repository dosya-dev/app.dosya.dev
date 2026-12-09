import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// No Worker or OffscreenCanvas in jsdom: thumbnails come from a stub that
// gives every photo a date, coordinates and a thumbnail.
vi.mock('./thumbs', () => ({
  makeThumb: async () => ({
    meta: { takenAt: 1_600_000_000, lat: 40.9912, lng: 29.0312, width: 400, height: 300, orientation: 1 },
    thumb: { bytes: new Uint8Array([7, 7]), ext: 'webp' },
  }),
}));

const { encodeCitiesBin } = await import('@/lib/places-core.generated');
const { __resetPlaceIndex } = await import('./places');
const hooks = await import('./use-vault-album');
const { useE2ee } = await import('@/stores/e2ee');
const { openVault } = await import('./vault-env.test-helper');
const { thumbUrlCount } = await import('./thumb-urls');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let qc: QueryClient;
let fetchSpy: ReturnType<typeof vi.fn>;
let urlSeq = 0;
const revoked: string[] = [];

const citiesBin = () => encodeCitiesBin({
  count: 1, names: ['Kadıköy'], coords: new Int32Array([409900, 290300]), countryCodes: 'TR', popTiers: '5', bigCities: [], countries: { TR: 'Turkey' },
});

beforeEach(() => {
  __resetPlaceIndex();
  hooks.stopVaultAlbum();
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  fetchSpy = vi.fn(async () => new Response(citiesBin() as BodyInit, { status: 200 }));
  vi.stubGlobal('fetch', fetchSpy);
  revoked.length = 0;
  URL.createObjectURL = () => `blob:t${++urlSeq}`;
  URL.revokeObjectURL = (u: string) => { revoked.push(u); };
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  vi.unstubAllGlobals();
  useE2ee.setState({ status: 'locked', activeWorkspaceId: null });
});

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 20; i++) {
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
    }
  });
};

async function renderHook<T>(hook: () => T): Promise<{ current: T }> {
  const out = { current: undefined as T };
  function Probe() {
    out.current = hook();
    return null;
  }
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<QueryClientProvider client={qc}><Probe /></QueryClientProvider>);
  });
  await flush();
  return out;
}

async function until(cond: () => boolean) {
  for (let i = 0; i < 50 && !cond(); i++) await flush();
  expect(cond()).toBe(true);
}

describe('vault album hooks', () => {
  it('are off when the flag is off: no store call at all', async () => {
    const spaces = openVault({ flag: false });
    spaces.sp1.addFile('', 'a.jpg');
    const r = await renderHook(() => ({ albums: hooks.useVaultAlbums(), backfill: hooks.useVaultBackfill() }));
    expect(r.current.albums.fetchStatus).toBe('idle');
    expect(spaces.sp1.calls).toEqual([]);
  });

  it('runs the backfill once per Space open and reports progress', async () => {
    const spaces = openVault();
    for (let i = 0; i < 3; i++) spaces.sp1.addFile('', `p${i}.jpg`);
    const r = await renderHook(() => ({ backfill: hooks.useVaultBackfill(), index: hooks.useVaultIndex() }));
    await until(() => !r.current.backfill.running && r.current.backfill.total === 3);
    expect(r.current.backfill.done).toBe(3);
    await until(() => (r.current.index.data?.length ?? 0) === 3);
    const walks = spaces.sp1.calls.filter((c) => c.op === 'list' && c.folderId === '').length;
    await flush();
    expect(spaces.sp1.calls.filter((c) => c.op === 'list' && c.folderId === '').length).toBe(walks);
  });

  it('does not backfill for a member who cannot write', async () => {
    const spaces = openVault();
    spaces.sp1.writable = false;
    spaces.sp1.addFile('', 'p.jpg');
    const r = await renderHook(() => hooks.useVaultBackfill());
    await flush();
    expect(r.current.running).toBe(false);
    expect(spaces.sp1.calls.filter((c) => c.op !== 'list' && c.op !== 'download')).toEqual([]);
  });

  it('revokes thumbnail URLs when the Space switches', async () => {
    const spaces = openVault();
    spaces.sp1.addFile('', 'p.jpg');
    const r = await renderHook(() => {
      const index = hooks.useVaultIndex();
      hooks.useVaultBackfill();
      return { index, url: hooks.useVaultThumbUrl(index.data?.[0]?.thumb ?? null) };
    });
    await until(() => r.current.url !== null);
    const url = r.current.url!;
    await act(async () => { useE2ee.setState({ activeWorkspaceId: 'sp2' }); });
    await flush();
    expect(revoked).toContain(url);
    expect(thumbUrlCount()).toBe(0);
  });

  it('request log contract: create, add, caption, backfill and trips send only GET cities.bin', async () => {
    const spaces = openVault();
    const ids = [spaces.sp1.addFile('', 'beach.jpg'), spaces.sp1.addFile('root', 'boat.jpg')];
    const r = await renderHook(() => ({
      m: hooks.useVaultAlbumMutations(),
      backfill: hooks.useVaultBackfill(),
      trips: hooks.useVaultTrips(),
      albums: hooks.useVaultAlbums(),
    }));
    await until(() => !r.current.backfill.running && r.current.backfill.total === 2);
    let albumId = '';
    await act(async () => {
      albumId = (await r.current.m.createAlbum.mutateAsync({ title: 'Secret Honeymoon', layout: 'story' })).id;
      await r.current.m.mutateAlbum.mutateAsync({ id: albumId, op: { type: 'add', fileIds: ids } });
      await r.current.m.mutateAlbum.mutateAsync({ id: albumId, op: { type: 'caption', day: '2020-09-13', text: 'Private caption' } });
    });
    await until(() => (r.current.trips.data?.length ?? 0) === 1);
    expect(r.current.trips.data![0].title_places).toEqual(['Kadıköy']);
    await until(() => r.current.albums.data?.[0]?.title === 'Secret Honeymoon');

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    for (const [input, init] of fetchSpy.mock.calls as [RequestInfo, RequestInit | undefined][]) {
      const url = String(input);
      expect(url.endsWith('/api/places/cities.bin')).toBe(true);
      expect(init?.method ?? 'GET').toBe('GET');
      const seen = `${url} ${String(init?.body ?? '')}`;
      for (const secret of ['Secret Honeymoon', 'Private caption', albumId, ...ids, 'lat', 'lng', '40.99', '29.03']) expect(seen).not.toContain(secret);
    }
  });

  it('no persistence: nothing decrypted reaches Cache Storage, IndexedDB or localStorage', async () => {
    const cachesOpen = vi.fn(async () => ({}));
    const idbOpen = vi.fn(() => ({}));
    vi.stubGlobal('caches', { open: cachesOpen });
    vi.stubGlobal('indexedDB', { open: idbOpen });
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const spaces = openVault();
    const ids = [spaces.sp1.addFile('', 'IMG_secret.jpg')];
    const r = await renderHook(() => {
      const index = hooks.useVaultIndex();
      return { index, b: hooks.useVaultBackfill(), m: hooks.useVaultAlbumMutations(), url: hooks.useVaultThumbUrl(index.data?.[0]?.thumb ?? null), trips: hooks.useVaultTrips() };
    });
    await until(() => r.current.url !== null);
    await act(async () => { await r.current.m.createAlbum.mutateAsync({ title: 'Secret Title', layout: 'gallery', items: ids }); });
    await flush();
    expect(cachesOpen).not.toHaveBeenCalled();
    expect(idbOpen).not.toHaveBeenCalled();
    for (const [k, v] of setItem.mock.calls) {
      for (const secret of ['Secret Title', 'IMG_secret', ...ids, '40.99', 'thumb']) expect(`${k}${v}`).not.toContain(secret);
    }
    setItem.mockRestore();
  });
});
