/**
 * `makeThumb`: metadata and a 512 px thumbnail for one decrypted Vault photo,
 * made off the main thread in `thumbs.worker.ts` (B3).
 *
 * HEIC/HEIF is decoded first through the HEIC worker pool with
 * `decodeHeicBlob`, which never caches or persists (never
 * `getHeicPreviewUrl`: that one writes to the Cache API). The decoded bytes
 * reach the pool as a `blob:` URL that is revoked as soon as it is read.
 */
import { renderThumb, THUMB_EDGE, type ThumbRequest, type ThumbResult } from './thumb-render';

export type { ThumbResult } from './thumb-render';

/** The part of a Worker this needs, so tests can hand in a fake. */
export interface ThumbWorkerLike {
  postMessage(msg: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((e: { data: unknown }) => void) | null;
  onerror: ((e: unknown) => void) | null;
}

interface Reply {
  id: number;
  result?: ThumbResult;
  error?: string;
}

const HEIC_RE = /\.(heic|heif)$/i;

export function createThumbMaker(deps: {
  spawn(): ThumbWorkerLike | null;
  decodeHeic(url: string, maxDim: number): Promise<Blob>;
  /** Used when no worker can run. Defaults to rendering on this thread (meta only where there is no OffscreenCanvas). */
  inline?: (req: ThumbRequest) => Promise<ThumbResult>;
}): (bytes: Uint8Array, name: string) => Promise<ThumbResult> {
  const inline = deps.inline ?? ((req: ThumbRequest) => renderThumb(req));
  let worker: ThumbWorkerLike | null = null;
  let nextId = 1;
  const pending = new Map<number, { resolve: (r: ThumbResult) => void; reject: (e: Error) => void }>();

  function failAll(err: Error) {
    for (const p of pending.values()) p.reject(err);
    pending.clear();
    worker?.terminate();
    worker = null;
  }

  function ensureWorker(): ThumbWorkerLike | null {
    if (worker) return worker;
    let w: ThumbWorkerLike | null = null;
    try {
      w = deps.spawn();
    } catch {
      w = null;
    }
    if (!w) return null;
    w.onmessage = (e) => {
      const reply = e.data as Reply;
      const p = pending.get(reply.id);
      if (!p) return;
      pending.delete(reply.id);
      if (reply.result) p.resolve(reply.result);
      else p.reject(new Error(reply.error ?? 'thumbnail failed'));
    };
    w.onerror = () => failAll(new Error('thumbnail worker crashed'));
    worker = w;
    return w;
  }

  function viaWorker(req: ThumbRequest): Promise<ThumbResult> | null {
    const w = ensureWorker();
    if (!w) return null;
    const id = nextId++;
    return new Promise<ThumbResult>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      try {
        w.postMessage({ id, ...req });
      } catch (err) {
        pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  async function decodeHeic(bytes: Uint8Array): Promise<Blob | null> {
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/heic' }));
    try {
      return await deps.decodeHeic(url, THUMB_EDGE);
    } catch {
      // No decoder here: the worker still tries the bytes as they are (Safari
      // reads HEIC natively), and gives meta with no thumb when it cannot.
      return null;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  return async (bytes, name) => {
    const decoded = HEIC_RE.test(name) ? await decodeHeic(bytes) : null;
    const req: ThumbRequest = { bytes, name, decoded };
    const job = viaWorker(req);
    if (job) {
      try {
        return await job;
      } catch {
        // A crashed worker: this one photo is drawn here instead.
      }
    }
    return await inline(req);
  };
}

export const makeThumb = createThumbMaker({
  spawn: () =>
    typeof Worker === 'undefined'
      ? null
      : (new Worker(new URL('./thumbs.worker.ts', import.meta.url), { type: 'module' }) as unknown as ThumbWorkerLike),
  decodeHeic: async (url, maxDim) => (await import('@/lib/heic')).decodeHeicBlob(url, maxDim),
});
