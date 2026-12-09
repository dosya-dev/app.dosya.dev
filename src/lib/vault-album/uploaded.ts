/**
 * Photos just uploaded into a Vault Space get their index entry and thumbnail
 * from the bytes already in memory (B3), so they are never downloaded again.
 *
 * The thumbnail is made the moment a photo is handed over, and the queue keeps
 * only that (a few dozen KB) plus the file's ids: never the photo itself, so a
 * long upload of large photos does not pile their bytes up in memory while
 * the batch waits. Uploads are gathered for a moment and committed together
 * (one thumb-shard write and one index write per batch of up to 50), and
 * dropped if the Space changes or the Vault locks before the batch runs.
 * Called fire-and-forget from `uploadFiles`.
 */
import { queryClient } from '@/lib/query-client';
import { indexFiles, type MakeThumb } from './backfill';
import { onVaultSpaceClosed, vaultAlbumContext } from './context';
import type { TreeFile } from './store.generated';
import { makeThumb as defaultMakeThumb, type ThumbResult } from './thumbs';

export interface UploadedPhoto {
  fileId: string;
  folderId: string;
  name: string;
  bytes: Uint8Array;
}

const FLUSH_DELAY_MS = 1500;
const BATCH = 50;

/** What waits in the queue: the ids, and the thumbnail being made. No photo bytes. */
interface Queued {
  fileId: string;
  folderId: string;
  name: string;
  prepared: Promise<ThumbResult>;
}

let make: MakeThumb = defaultMakeThumb;

/** Test seam. */
export function __setUploadedMakeThumb(m: MakeThumb | null): void {
  make = m ?? defaultMakeThumb;
}

/** Test seam: what the queue holds right now. */
export function __queuedForTest(): readonly Queued[] {
  return queue?.items ?? [];
}

interface Queue {
  spaceId: string;
  items: Queued[];
  done: Promise<void>;
  settle: (p: Promise<void>) => void;
}

let queue: Queue | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let controller = new AbortController();

onVaultSpaceClosed(() => {
  queue?.settle(Promise.resolve());
  queue = null;
  if (timer) clearTimeout(timer);
  timer = null;
  controller.abort();
  controller = new AbortController();
});

function newQueue(spaceId: string): Queue {
  let settle!: (p: Promise<void>) => void;
  const done = new Promise<void>((resolve, reject) => {
    settle = (p) => p.then(resolve, reject);
  });
  return { spaceId, items: [], done, settle };
}

/** Resolves once this photo's batch is indexed (or dropped); rejects when that batch failed. */
export function vaultAlbumUploaded(photo: UploadedPhoto): Promise<void> {
  const ctx = vaultAlbumContext();
  if (!ctx || !ctx.ops.canWrite()) return Promise.resolve();
  if (queue && queue.spaceId !== ctx.spaceId) {
    queue.settle(Promise.resolve());
    queue = null;
  }
  if (!queue) queue = newQueue(ctx.spaceId);
  const q = queue;
  const prepared = make(photo.bytes, photo.name);
  // A failed thumbnail fails only this photo (indexFiles skips it).
  prepared.catch(() => {});
  q.items.push({ fileId: photo.fileId, folderId: photo.folderId, name: photo.name, prepared });
  if (timer) clearTimeout(timer);
  timer = null;
  const run = () => {
    timer = null;
    if (queue === q) queue = null;
    q.settle(flush(q));
  };
  if (q.items.length >= BATCH) run();
  else timer = setTimeout(run, FLUSH_DELAY_MS);
  return q.done;
}

async function flush(batch: Queue): Promise<void> {
  if (batch.items.length === 0) return;
  const ctx = vaultAlbumContext();
  if (!ctx || ctx.spaceId !== batch.spaceId || !ctx.ops.canWrite()) return;
  const signal = controller.signal;

  // The index keeps each file's contentRef prefix and time, which only the
  // folder listing knows: one listing per folder.
  const byFolder = new Map<string, Queued[]>();
  for (const p of batch.items) byFolder.set(p.folderId, [...(byFolder.get(p.folderId) ?? []), p]);
  const files: TreeFile[] = [];
  const prepared = new Map<string, Promise<ThumbResult>>();
  for (const [folderId, photos] of byFolder) {
    const entries = new Map((await ctx.ops.list(folderId, { fresh: true })).map((e) => [e.id, e]));
    if (signal.aborted) return;
    for (const p of photos) {
      const e = entries.get(p.fileId);
      if (!e) continue;
      files.push({ fileId: p.fileId, folderId, name: p.name, ref: e.contentRef.slice(0, 16), timestamp: e.timestamp });
      prepared.set(p.fileId, p.prepared);
    }
  }
  await indexFiles(ctx.store, ctx.ops, files, { batch: BATCH, signal, prepared });
  if (!signal.aborted) void queryClient.invalidateQueries({ queryKey: ['vault-album', batch.spaceId] });
}
