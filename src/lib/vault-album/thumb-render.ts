/**
 * One Vault photo -> its metadata and a small thumbnail (B3). Runs inside
 * `thumbs.worker.ts`; kept apart from the worker's message wiring so it can
 * be tested with a fake bitmap and canvas.
 *
 * Everything happens in memory: the decrypted bytes come in, the thumbnail
 * bytes go out to be encrypted into the Space. Nothing is cached.
 */
import { readPhotoMeta, type PhotoMeta } from './exif.generated';

export const THUMB_EDGE = 512;
const WEBP_QUALITY = 0.75;
const JPEG_QUALITY = 0.8;

export interface ThumbRequest {
  bytes: Uint8Array;
  name: string;
  /** An already-decoded image (HEIC, decoded on the main thread's pool), drawn instead of `bytes`. */
  decoded?: Blob | null;
}

export interface ThumbResult {
  meta: PhotoMeta;
  thumb: { bytes: Uint8Array; ext: 'webp' | 'jpg' } | null;
}

interface BitmapLike {
  width: number;
  height: number;
  close(): void;
}

interface CanvasLike {
  getContext(type: '2d'): { drawImage(img: never, x: number, y: number, w: number, h: number): void } | null;
  convertToBlob(opts: { type: string; quality: number }): Promise<Blob>;
}

export interface RenderEnv {
  createImageBitmap(source: Blob, opts: { imageOrientation: 'from-image' }): Promise<BitmapLike>;
  createCanvas(w: number, h: number): CanvasLike;
}

function defaultEnv(): RenderEnv | null {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') return null;
  return {
    createImageBitmap: (b, o) => createImageBitmap(b, o),
    createCanvas: (w, h) => new OffscreenCanvas(w, h) as unknown as CanvasLike,
  };
}

/** EXIF pixel sizes are before rotation; orientations 5-8 swap them. */
function orientedSize(meta: PhotoMeta): { width: number | null; height: number | null } {
  const swap = meta.orientation !== null && meta.orientation >= 5 && meta.orientation <= 8;
  return swap ? { width: meta.height, height: meta.width } : { width: meta.width, height: meta.height };
}

/**
 * Never throws: an image this browser cannot decode (RAW, corrupt bytes, HEIC
 * without a decoder) still gives its metadata, with `thumb: null`, so the
 * index gets an entry and the grid a placeholder rather than a retry forever.
 */
export async function renderThumb(req: ThumbRequest, env: RenderEnv | null = defaultEnv()): Promise<ThumbResult> {
  const read = readPhotoMeta(req.bytes);
  let meta: PhotoMeta = { ...read, ...orientedSize(read) };
  if (!env) return { meta, thumb: null };
  try {
    const source = req.decoded ?? new Blob([req.bytes as BlobPart]);
    const bitmap = await env.createImageBitmap(source, { imageOrientation: 'from-image' });
    try {
      // A full decode knows the real (rotated) size. A pre-decoded HEIC is
      // already a small preview, so its size only stands in when EXIF had none.
      if (!req.decoded || meta.width === null || meta.height === null) meta = { ...meta, width: bitmap.width, height: bitmap.height };
      const scale = Math.min(1, THUMB_EDGE / Math.max(bitmap.width, bitmap.height));
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = env.createCanvas(w, h);
      const ctx = canvas.getContext('2d');
      if (!ctx) return { meta, thumb: null };
      ctx.drawImage(bitmap as never, 0, 0, w, h);
      let blob = await canvas.convertToBlob({ type: 'image/webp', quality: WEBP_QUALITY });
      let ext: 'webp' | 'jpg' = 'webp';
      // A browser that cannot encode WebP hands back a PNG instead.
      if (blob.type !== 'image/webp') {
        blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: JPEG_QUALITY });
        ext = 'jpg';
      }
      return { meta, thumb: { bytes: new Uint8Array(await blob.arrayBuffer()), ext } };
    } finally {
      bitmap.close();
    }
  } catch {
    return { meta, thumb: null };
  }
}
