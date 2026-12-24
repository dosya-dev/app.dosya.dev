// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const STORE = 'heic-thumbs-v1';

/** A Cache API stand-in: one map per store name, as the browser keeps them across page loads. */
function fakeCaches() {
  const stores = new Map<string, Map<string, Blob>>();
  const api = {
    open: async (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const m = stores.get(name)!;
      return {
        match: async (req: string) => (m.has(req) ? new Response(m.get(req)!) : undefined),
        put: async (req: string, res: Response) => { m.set(req, await res.blob()); },
        keys: async () => [...m.keys()],
        delete: async (req: string) => m.delete(req),
      };
    },
    delete: async (name: string) => stores.delete(name),
  };
  vi.stubGlobal('caches', api);
  return { stores, api };
}

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

/** The module as a fresh page load has it. */
let heic: typeof import('./heic-persist');
const loadPage = async () => {
  vi.resetModules();
  heic = await import('./heic-persist');
};

beforeEach(loadPage);
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('kept HEIC thumbnails', () => {
  it('survive a reload', async () => {
    fakeCaches();
    heic.persistPut('f1:1:256', new Blob(['picture']));
    await flush();
    await loadPage();
    expect(await (await heic.persistGet('f1:1:256'))?.text()).toBe('picture');
  });

  it('go when the person signs out', async () => {
    const { stores } = fakeCaches();
    heic.persistPut('f1:1:256', new Blob(['picture']));
    await flush();
    expect(stores.get(STORE)?.size).toBe(1);
    await heic.clearPersistedThumbs();
    expect(stores.has(STORE)).toBe(false);
  });

  it('are not written again by a photo that was still being decoded', async () => {
    const { stores, api } = fakeCaches();
    // One has just asked for the store, one is not that far yet.
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    vi.stubGlobal('caches', { ...api, open: async (name: string) => { await gate; return api.open(name); } });
    heic.persistPut('f1:1:256', new Blob(['picture']));
    await heic.clearPersistedThumbs();
    release();
    heic.persistPut('f2:1:256', new Blob(['picture']));
    await flush();
    expect(stores.get(STORE)?.size ?? 0).toBe(0);
  });

  it('that cannot be deleted do not stop the sign-out', async () => {
    vi.stubGlobal('caches', undefined);
    await expect(heic.clearPersistedThumbs()).resolves.toBeUndefined();
    vi.stubGlobal('caches', { delete: async () => { throw new DOMException('denied', 'SecurityError'); } });
    await expect(heic.clearPersistedThumbs()).resolves.toBeUndefined();
    vi.stubGlobal('caches', { delete: () => { throw new DOMException('denied', 'SecurityError'); } });
    await expect(heic.clearPersistedThumbs()).resolves.toBeUndefined();
  });

  it('that take long to delete do not hold the sign-out up', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('caches', { delete: () => new Promise(() => {}) });
    const done = vi.fn();
    void heic.clearPersistedThumbs().then(done);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(done).toHaveBeenCalledTimes(1);
  });
});
