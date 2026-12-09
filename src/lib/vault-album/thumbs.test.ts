import { describe, it, expect, vi, afterEach } from 'vitest';
import { createThumbMaker, type ThumbWorkerLike } from './thumbs';
import { renderThumb, type RenderEnv, type ThumbRequest } from './thumb-render';

function fakeBlob(type: string, bytes = [9, 9]): Blob {
  return { type, arrayBuffer: async () => new Uint8Array(bytes).buffer } as unknown as Blob;
}

function env(opts: { w?: number; h?: number; types?: string[]; fail?: boolean } = {}) {
  const sizes: [number, number][] = [];
  const asked: string[] = [];
  const types = [...(opts.types ?? ['image/webp'])];
  const e: RenderEnv = {
    createImageBitmap: async () => {
      if (opts.fail) throw new Error('cannot decode');
      return { width: opts.w ?? 2048, height: opts.h ?? 1024, close: () => {} };
    },
    createCanvas: (w, h) => {
      sizes.push([w, h]);
      return {
        getContext: () => ({ drawImage: () => {} }),
        convertToBlob: async (o) => {
          asked.push(o.type);
          return fakeBlob(types.shift() ?? o.type);
        },
      };
    },
  };
  return { e, sizes, asked };
}

/** A worker that runs the real render code in-process with the fake canvas. */
function fakeWorker(renderEnv: RenderEnv, posted: unknown[] = []): ThumbWorkerLike {
  const w: ThumbWorkerLike = {
    onmessage: null,
    onerror: null,
    terminate: () => {},
    postMessage: (msg) => {
      posted.push(msg);
      const { id, ...req } = msg as ThumbRequest & { id: number };
      void renderThumb(req, renderEnv).then((result) => w.onmessage?.({ data: { id, result } }));
    },
  };
  return w;
}

afterEach(() => vi.unstubAllGlobals());

describe('makeThumb', () => {
  it('makes a 512 px WebP and returns the metadata', async () => {
    const { e, sizes, asked } = env();
    const make = createThumbMaker({ spawn: () => fakeWorker(e), decodeHeic: async () => fakeBlob('image/jpeg') });
    const r = await make(new Uint8Array([1, 2, 3]), 'a.jpg');
    expect(r.thumb?.ext).toBe('webp');
    expect(Array.from(r.thumb!.bytes)).toEqual([9, 9]);
    expect(sizes).toEqual([[512, 256]]);
    expect(asked).toEqual(['image/webp']);
    expect(r.meta).toMatchObject({ width: 2048, height: 1024, takenAt: null });
  });

  it('falls back to JPEG when the browser cannot encode WebP', async () => {
    const { e, asked } = env({ types: ['image/png', 'image/jpeg'] });
    const make = createThumbMaker({ spawn: () => fakeWorker(e), decodeHeic: async () => fakeBlob('image/jpeg') });
    const r = await make(new Uint8Array([1]), 'a.png');
    expect(r.thumb?.ext).toBe('jpg');
    expect(asked).toEqual(['image/webp', 'image/jpeg']);
  });

  it('a decode failure gives thumb null with the metadata', async () => {
    const { e } = env({ fail: true });
    const make = createThumbMaker({ spawn: () => fakeWorker(e), decodeHeic: async () => fakeBlob('image/jpeg') });
    const r = await make(new Uint8Array([0, 1, 2]), 'raw.jpg');
    expect(r.thumb).toBeNull();
    expect(r.meta).toEqual({ takenAt: null, lat: null, lng: null, width: null, height: null, orientation: null });
  });

  it('decodes HEIC through decodeHeic with a revoked blob URL, and hands the decoded image to the worker', async () => {
    const created: string[] = [];
    const revoked: string[] = [];
    vi.stubGlobal('URL', Object.assign(Object.create(URL), {
      createObjectURL: () => { created.push('blob:x'); return 'blob:x'; },
      revokeObjectURL: (u: string) => revoked.push(u),
    }));
    const decoded = fakeBlob('image/jpeg');
    const decodeHeic = vi.fn(async () => decoded);
    const posted: unknown[] = [];
    const { e } = env({ w: 512, h: 384 });
    const make = createThumbMaker({ spawn: () => fakeWorker(e, posted), decodeHeic });
    const r = await make(new Uint8Array([1]), 'IMG_1.HEIC');
    expect(decodeHeic).toHaveBeenCalledWith('blob:x', 512);
    expect(revoked).toEqual(['blob:x']);
    expect((posted[0] as ThumbRequest).decoded).toBe(decoded);
    expect(r.thumb).not.toBeNull();
  });

  it('draws on this thread when the worker crashes, and when there is no worker', async () => {
    const inline = vi.fn(async () => ({ meta: { takenAt: null, lat: null, lng: null, width: null, height: null, orientation: null }, thumb: null }));
    const crashing: ThumbWorkerLike = { onmessage: null, onerror: null, terminate: () => {}, postMessage: () => crashing.onerror?.(new Error('x')) };
    await createThumbMaker({ spawn: () => crashing, decodeHeic: async () => fakeBlob(''), inline })(new Uint8Array([1]), 'a.jpg');
    await createThumbMaker({ spawn: () => null, decodeHeic: async () => fakeBlob(''), inline })(new Uint8Array([1]), 'a.jpg');
    expect(inline).toHaveBeenCalledTimes(2);
  });
});
