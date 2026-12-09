import { describe, it, expect, vi } from 'vitest';
import { createVaultAlbumStore } from './store.generated';
import { runBackfill, type MakeThumb } from './backfill';
import { fakeSpace } from './fake-ops.test-helper';

const deps = () => {
  let i = 0;
  return { now: () => 1_700_000_000_000, newId: () => `id${++i}` };
};

const thumbOk: MakeThumb = async () => ({
  meta: { takenAt: 1_600_000_000, lat: 41, lng: 29, width: 4000, height: 3000, orientation: 1 },
  thumb: { bytes: new Uint8Array([7]), ext: 'webp' },
});

/** Photos under both roots ('' on web, 'root' on mobile). */
function setup(photos: number) {
  const space = fakeSpace();
  const ids: string[] = [];
  for (let i = 0; i < photos; i++) ids.push(space.addFile(i % 2 ? 'root' : '', `p${i}.jpg`, new Uint8Array([i % 256]), 1_700_000_000_000 + i));
  const store = createVaultAlbumStore(space, deps());
  return { space, store, ids };
}

const opts = (over: Partial<Parameters<typeof runBackfill>[2]> = {}) => ({
  limit: 1000, batch: 50, onProgress: vi.fn(), signal: new AbortController().signal, makeThumb: thumbOk, ...over,
});

describe('runBackfill', () => {
  it('indexes 120 photos in 3 index commits and reports progress up to 120/120', async () => {
    const { space, store } = setup(120);
    const add = vi.spyOn(store, 'addIndexEntries');
    const o = opts();
    await runBackfill(store, space, o);
    expect(add).toHaveBeenCalledTimes(3);
    expect(add.mock.calls.map((c) => c[0].length)).toEqual([50, 50, 20]);
    expect(o.onProgress).toHaveBeenCalledWith(0, 120);
    expect(o.onProgress).toHaveBeenLastCalledWith(120, 120);
    const index = await store.readIndex();
    expect(index).toHaveLength(120);
    expect(index[0]).toMatchObject({ taken_at: 1_600_000_000, lat: 41, lng: 29, w: 4000, h: 3000, kind: 'image' });
    expect(index.every((e) => e.thumb !== null)).toBe(true);
  });

  it('stops at the session limit (1,000)', async () => {
    const { space, store } = setup(1005);
    const make = vi.fn(thumbOk);
    await runBackfill(store, space, opts({ makeThumb: make }));
    expect(make).toHaveBeenCalledTimes(1000);
    expect(await store.readIndex()).toHaveLength(1000);
  });

  it('does nothing at all when the member cannot write', async () => {
    const { space, store } = setup(5);
    space.writable = false;
    await runBackfill(store, space, opts());
    expect(space.calls).toEqual([]);
  });

  it('stops when the signal aborts', async () => {
    const { space, store } = setup(120);
    const ac = new AbortController();
    let n = 0;
    const make: MakeThumb = async (b, name) => {
      if (++n === 10) ac.abort();
      return thumbOk(b, name);
    };
    const add = vi.spyOn(store, 'addIndexEntries');
    await runBackfill(store, space, opts({ signal: ac.signal, makeThumb: make }));
    expect(n).toBe(10);
    expect(add).not.toHaveBeenCalled();
  });

  it('never downloads a file whose bytes it was handed', async () => {
    const { space, store, ids } = setup(3);
    const uploaded = new Map([[ids[0], new Uint8Array([42])]]);
    const make = vi.fn(thumbOk);
    await runBackfill(store, space, opts({ uploaded, makeThumb: make }));
    const downloads = space.calls.filter((c) => c.op === 'download' && c.id === ids[0]);
    expect(downloads).toEqual([]);
    expect(make.mock.calls.some((c) => c[0][0] === 42)).toBe(true);
  });

  it('indexes an undecodable photo with thumb null and its upload time, so it is not retried', async () => {
    const { space, store } = setup(1);
    const none: MakeThumb = async () => ({ meta: { takenAt: null, lat: null, lng: null, width: null, height: null, orientation: null }, thumb: null });
    await runBackfill(store, space, opts({ makeThumb: none }));
    const [e] = await store.readIndex();
    expect(e).toMatchObject({ thumb: null, taken_at: 1_700_000_000, w: 0, h: 0 });
    expect(e.lat).toBeUndefined();
    const again = vi.fn(none);
    await runBackfill(store, space, opts({ makeThumb: again }));
    expect(again).not.toHaveBeenCalled();
  });

  it('re-picks indexed photos whose thumbnail shard went missing (store.thumbNames)', async () => {
    const { space, store } = setup(2);
    await runBackfill(store, space, opts());
    // A concurrent prune on another device removed the shard.
    space.folders.get('album-sys-thumbs')!.clear();
    const make = vi.fn(thumbOk);
    await runBackfill(store, space, opts({ makeThumb: make }));
    expect(make).toHaveBeenCalledTimes(2);
  });

  it('packs each batch into the thumb shards with one putThumbs call', async () => {
    const { space, store } = setup(120);
    const put = vi.spyOn(store, 'putThumbs');
    await runBackfill(store, space, opts());
    expect(put.mock.calls.map((c) => c[0].length)).toEqual([50, 50, 20]);
    expect(space.folders.get('album-sys-thumbs')!.size).toBe(1);
  });

  it('a thumbnail that cannot be stored leaves its photo unindexed, to be made again next session', async () => {
    const { space, store } = setup(2);
    vi.spyOn(store, 'putThumbs').mockRejectedValueOnce(new Error('network'));
    await runBackfill(store, space, opts());
    expect(await store.readIndex()).toEqual([]);
    const make = vi.fn(thumbOk);
    await runBackfill(store, space, opts({ makeThumb: make }));
    expect(make).toHaveBeenCalledTimes(2);
    expect((await store.readIndex()).every((e) => e.thumb?.startsWith('0/'))).toBe(true);
  });

  it('prunes only after a complete walk', async () => {
    const { space, store } = setup(2);
    const prune = vi.spyOn(store, 'pruneIndex');
    await runBackfill(store, space, opts());
    expect(prune).toHaveBeenCalledTimes(1);
    const list = space.list.bind(space);
    space.list = async (id) => (id === '' ? Promise.reject(new Error('net')) : list(id));
    prune.mockClear();
    await runBackfill(store, space, opts());
    expect(prune).not.toHaveBeenCalled();
  });
});
