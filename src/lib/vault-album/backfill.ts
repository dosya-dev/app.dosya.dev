/**
 * The Vault photo backfill (B3): photos uploaded before Album, or from a
 * device that did not index them, get their index entry and thumbnail here.
 *
 * Bounded per session (1,000 on web), committed in batches of 50, and run
 * only by a member who can write. It stops when the signal aborts, which the
 * caller does on Space switch and on lock; the engine's album calls also
 * reject once the Space they were made for is closed, so nothing can land in
 * another Space.
 */
import type { PhotoIndexEntry } from './format.generated';
import { planBackfill, walkSpaceTree, type TreeFile, type VaultAlbumStore, type VaultFileOps } from './store.generated';
import { makeThumb as defaultMakeThumb, type ThumbResult } from './thumbs';

export type MakeThumb = (bytes: Uint8Array, name: string) => Promise<ThumbResult>;

export interface BackfillOptions {
  limit: number;
  batch: number;
  onProgress(done: number, total: number): void;
  signal: AbortSignal;
  /** Bytes already in memory (just uploaded): never downloaded again. */
  uploaded?: Map<string, Uint8Array>;
  /** Thumbnails already made (at upload time): neither downloaded nor decoded again. */
  prepared?: Map<string, Promise<ThumbResult>>;
  /** Test seam. */
  makeThumb?: MakeThumb;
}

/** The index entry for one photo. An undecodable photo gets `thumb: null` and its upload time. */
export function indexEntryFor(f: TreeFile, r: ThumbResult, thumb: string | null): PhotoIndexEntry {
  const e: PhotoIndexEntry = {
    fileId: f.fileId,
    folderId: f.folderId,
    ref: f.ref,
    at: f.timestamp,
    taken_at: r.meta.takenAt ?? Math.floor(f.timestamp / 1000),
    w: r.meta.width ?? 0,
    h: r.meta.height ?? 0,
    kind: 'image',
    thumb,
  };
  if (r.meta.lat !== null && r.meta.lng !== null) {
    e.lat = r.meta.lat;
    e.lng = r.meta.lng;
  }
  return e;
}

/**
 * Thumbnail and index `files`, committing every `batch`: the batch's
 * thumbnails go into the thumb shards with one `putThumbs` call, then the
 * batch's entries with one `addIndexEntries`. A photo that cannot be
 * downloaded, or whose thumbnail could not be stored, gets no entry (the next
 * session tries again); one that cannot be decoded is indexed with
 * `thumb: null` so it is never retried forever.
 */
export async function indexFiles(
  store: VaultAlbumStore,
  ops: VaultFileOps,
  files: TreeFile[],
  opts: Pick<BackfillOptions, 'batch' | 'signal' | 'uploaded' | 'prepared' | 'makeThumb'> & { onDone?(done: number): void },
): Promise<void> {
  const make = opts.makeThumb ?? defaultMakeThumb;
  let pending: { f: TreeFile; r: ThumbResult }[] = [];
  let done = 0;
  const flush = async () => {
    const batch = pending;
    pending = [];
    if (batch.length === 0 || opts.signal.aborted) return;
    const withThumb = batch.filter((p) => p.r.thumb !== null);
    let refs = new Map<string, string>();
    let thumbsFailed = false;
    if (withThumb.length > 0) {
      try {
        refs = await store.putThumbs(withThumb.map((p) => ({ fileId: p.f.fileId, ref: p.f.ref, bytes: p.r.thumb!.bytes, ext: p.r.thumb!.ext })));
      } catch {
        thumbsFailed = true;
      }
    }
    if (opts.signal.aborted) return;
    const entries: PhotoIndexEntry[] = [];
    for (const p of batch) {
      if (p.r.thumb === null) entries.push(indexEntryFor(p.f, p.r, null));
      else if (!thumbsFailed && refs.has(p.f.fileId)) entries.push(indexEntryFor(p.f, p.r, refs.get(p.f.fileId)!));
    }
    if (entries.length > 0) await store.addIndexEntries(entries);
  };
  for (const f of files) {
    if (opts.signal.aborted || !ops.canWrite()) return;
    const ready = opts.prepared?.get(f.fileId);
    if (ready) {
      let r: ThumbResult;
      try {
        r = await ready;
      } catch {
        done += 1;
        opts.onDone?.(done);
        continue;
      }
      if (opts.signal.aborted) return;
      pending.push({ f, r });
      done += 1;
      opts.onDone?.(done);
      if (pending.length >= opts.batch) await flush();
      continue;
    }
    let bytes = opts.uploaded?.get(f.fileId);
    if (!bytes) {
      try {
        bytes = await ops.download(f.folderId, f.fileId);
      } catch {
        if (opts.signal.aborted) return;
        done += 1;
        opts.onDone?.(done);
        continue;
      }
    }
    if (opts.signal.aborted) return;
    const r = await make(bytes, f.name);
    if (opts.signal.aborted) return;
    pending.push({ f, r });
    done += 1;
    opts.onDone?.(done);
    if (pending.length >= opts.batch) await flush();
  }
  await flush();
}

export async function runBackfill(store: VaultAlbumStore, ops: VaultFileOps, opts: BackfillOptions): Promise<void> {
  if (!ops.canWrite() || opts.signal.aborted) return;
  const walk = await walkSpaceTree(ops);
  if (opts.signal.aborted) return;
  // Only a walk that saw every folder may prune: an unseen folder is not a deleted one.
  if (!walk.truncated) await store.pruneIndex(walk);
  if (opts.signal.aborted) return;
  const index = await store.readIndex();
  // Entries whose thumbnail file is gone (a concurrent prune) are picked again.
  const plan = planBackfill(walk.files, index, opts.limit, await store.thumbNames(index));
  const total = plan.length;
  opts.onProgress(0, total);
  if (total === 0) return;
  await indexFiles(store, ops, plan, { ...opts, onDone: (done) => opts.onProgress(done, total) });
}
