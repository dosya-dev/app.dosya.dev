/**
 * Runs a Takeout plan: for each item, read its bytes out of the zip, upload
 * them into the right folder, and send Google's date and place for it.
 *
 * Everything with a side effect is injected (Deps), so the ordering, retry,
 * resume and pause rules are testable without a network or a zip.
 *
 * Every item that landed goes on a record (record.ts). Choosing the zips
 * again, after a closed tab or because one of them was damaged, leaves those
 * items out, and so does choosing the next export.
 */
import { parseSidecar, type PhotoMeta } from './sidecar';
import { countItems, ROOT_FOLDER, type Archive, type Count, type EntryRef, type ItemKind, type Plan, type PlanItem } from './plan';
import { ImportRecord, productFolder, resumeKey, type RecordStorage } from './record';
import { noFreeSlot, type Tries } from './upload';
import { ZipError, type ZipEntry, type ZipErrorCode } from './zip';

export { resumeKey };

export interface MetaItem { file_id: string; captured_at: string | null; latitude: number | null; longitude: number | null }

export interface Deps {
  /** The item's bytes, checked (zip.ts entryBlob in production). */
  readEntry: (file: File, item: PlanItem['entry']) => Promise<Blob>;
  /** Creates (or finds) a folder path under `parentId`; resolves to the leaf id. */
  ensureFolder: (path: string, parentId: string | null) => Promise<string>;
  /** Uploads and resolves to the new file id. `tries` is the same object on every try of a file. */
  upload: (blob: Blob, target: { folderId: string | null; name: string; mtimeMs: number; tries: Tries }) => Promise<string>;
  postMeta: (items: MetaItem[]) => Promise<void>;
  /** Waits; injected so tests do not. */
  sleep: (ms: number) => Promise<void>;
  /** Whether a folder was deleted or is in the trash. No answer is a no. */
  folderGone?: (id: string) => Promise<boolean>;
  storage?: RecordStorage | null;
}

/**
 * What has come in since the zips were chosen, by item key. To the person a
 * pause and a Continue are one import, so all the runs of it share this.
 */
export interface Session { done: Set<string>; dates: Set<string>; places: Set<string> }
export const newSession = (): Session => ({ done: new Set(), dates: new Set(), places: new Set() });

/** Why a file was not imported, or why the run stopped. */
export interface Reason {
  /** As the server or the browser worded it. */
  reason: string;
  /** Set when a zip is at fault; the page words that itself. */
  zip?: { file: string; code: ZipErrorCode };
}

export interface Failure extends Reason { name: string; dir: string; kind: ItemKind }

export interface Progress {
  total: number;
  totalBytes: number;
  done: number;
  doneBytes: number;
  /** Items left out because an earlier import brought them in. Counted in `done` as well. */
  resumed: number;
  datesApplied: number;
  placesApplied: number;
  failures: Failure[];
}

/** What earlier imports into the same folder did for the chosen zips. */
export interface Earlier {
  /** Files they brought in. This import leaves them out. */
  files: number;
  /** What the zips hold beside those. */
  rest: Count;
  /** The zips they got to the end of. */
  zips: string[];
}

export type RunOutcome = 'done' | 'paused' | 'stopped';

/** Uploads in flight at once. Matches the upload queue's default. */
export const CONCURRENCY = 3;
/** Sidecar dates and places sent per call. */
export const META_BATCH = 50;
/** Consecutive failures after which the run stops rather than failing every file the same way (a full workspace, a lost session). */
export const STOP_AFTER = 8;

/** Waits of 3 s for a slot that somebody else holds before a file fails: 16 minutes. */
const BUSY_WAITS = 320;
/** What can be wrong with one file inside a zip. Anything else will stop the next file as well. */
const ONLY_THIS_FILE: ZipErrorCode[] = ['damaged', 'encrypted', 'unsupported'];
const isOnlyThisFile = (err: unknown): err is ZipError => err instanceof ZipError && ONLY_THIS_FILE.includes(err.code);
const statusOf = (err: unknown) => (err as { status?: number })?.status ?? 0;

export interface RunOptions {
  workspaceId: string;
  destFolderId: string | null;
  /** The destination these files went to before, when that import has been moved into `destFolderId` since: its record is the one that counts. */
  recordOf?: string | null;
  applyDates: boolean;
  /** Import what an earlier import brought in as well. */
  again?: boolean;
  session?: Session;
}

export class TakeoutRun {
  readonly progress: Progress;
  earlier: Earlier;
  private queue: PlanItem[] = [];
  private pausing = false;
  private stopReason: Reason | null = null;
  private folders = new Map<string, Promise<string>>();
  private places = new Map<string, Promise<string>>();
  /** The files being uploaded, each by what its tries have in common. */
  private readonly uploading = new Set<Tries>();
  private meta: MetaItem[] = [];
  private consecutiveFailures = 0;
  private copies: Map<string, EntryRef[]> | null = null;
  private readonly record: ImportRecord;
  private readonly session: Session;

  constructor(
    private readonly archives: Archive[],
    private readonly plan: Plan,
    private readonly opts: RunOptions,
    private readonly deps: Deps,
    private readonly onProgress: (p: Progress) => void = () => {},
  ) {
    this.session = opts.session ?? newSession();
    this.record = new ImportRecord(deps.storage, resumeKey(opts.workspaceId, opts.recordOf === undefined ? opts.destFolderId : opts.recordOf));
    this.record.carryOver(plan.items, archives);
    this.progress = {
      total: plan.items.length, totalBytes: plan.bytes, done: 0, doneBytes: 0,
      resumed: 0, datesApplied: this.session.dates.size, placesApplied: this.session.places.size, failures: [],
    };
    this.earlier = this.takeStock();
  }

  /** Stop picking new files; the ones in flight finish. One that still waits for a slot is left for later. */
  pause() { this.pausing = true; }

  /** Why the run stopped on its own, once run() answered 'stopped'. */
  get stoppedBecause() { return this.stopReason; }

  /** Whether an earlier import into this folder was one of the same export. */
  get goesOn() { return this.record.knowsExportOf(this.archives.map((a) => a.file.name)); }

  /**
   * Files whose folder has been deleted are to come in again. Part of run();
   * the page calls it on its own to say beforehand what will be left out.
   */
  async check(): Promise<void> {
    const lost = this.deps.folderGone ? await this.record.dropDeleted(this.plan.items, this.deps.folderGone) : null;
    if (!lost) return;
    for (const item of lost) this.session.done.delete(item.key);
    this.earlier = this.takeStock();
    this.onProgress(this.progress);
  }

  async run(): Promise<RunOutcome> {
    await this.check();
    const zips = this.archives.map((a) => a.file.name);
    this.record.begin(zips);
    let cursor = 0;
    const worker = async () => {
      while (cursor < this.queue.length && !this.pausing && !this.stopReason) {
        await this.one(this.queue[cursor++]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, this.queue.length) }, worker));
    await this.flushMeta(true);
    if (this.stopReason || (this.pausing && this.progress.done < this.progress.total)) {
      this.record.save();
      return this.stopReason ? 'stopped' : 'paused';
    }
    this.record.finish(zips);
    return 'done';
  }

  /** The folder to open afterwards: the one this run filled, or else the one that has the files an earlier import brought in. */
  async openFolder(): Promise<string | null> {
    if (this.places.size === 0) return this.record.placeOf(this.plan.items) ?? null;
    return this.folder(ROOT_FOLDER).catch(() => null);
  }

  /** Tells what is in dosya already from what is to be uploaded. */
  private takeStock(): Earlier {
    const { items } = this.plan;
    const mine = new Set(items.filter((i) => this.session.done.has(i.key)));
    // On request they come in again. The record keeps them meanwhile, because this import may not get to all of them.
    const before = new Set(this.opts.again ? [] : items.filter((i) => !mine.has(i) && this.record.has(i)));
    this.queue = items.filter((i) => !mine.has(i) && !before.has(i));
    this.progress.resumed = before.size;
    this.progress.done = items.length - this.queue.length;
    this.progress.doneBytes = this.plan.bytes - countItems(this.queue).bytes;
    return { files: before.size, rest: before.size > 0 ? countItems(items.filter((i) => !before.has(i))) : this.plan, zips: this.record.zips };
  }

  private async one(item: PlanItem): Promise<void> {
    const archive = this.archives[item.archive];
    try {
      const meta = this.opts.applyDates && item.sidecar ? await this.readMeta(item) : null;
      const blob = await this.read(item);
      const folderId = await this.folder(item.dir);
      const mtimeMs = meta?.capturedAt ? Date.parse(meta.capturedAt) : (item.entry.mtime ?? 0);
      const tries: Tries = {};
      this.uploading.add(tries);
      const fileId = await this.withRetry(() => this.deps.upload(blob, { folderId, name: item.name, mtimeMs, tries }))
        .finally(() => this.uploading.delete(tries));
      if (meta && fileId) {
        this.meta.push({ file_id: fileId, captured_at: meta.capturedAt, latitude: meta.latitude, longitude: meta.longitude });
        if (meta.capturedAt) this.progress.datesApplied = this.session.dates.add(item.key).size;
        if (meta.latitude !== null) this.progress.placesApplied = this.session.places.add(item.key).size;
        await this.flushMeta(false);
      }
      this.consecutiveFailures = 0;
      this.session.done.add(item.key);
      this.record.add(item, await this.place(productFolder(item.dir)), await this.place(ROOT_FOLDER));
    } catch (err) {
      // Not begun, so neither done nor failed: it goes in when the import is continued.
      if (this.pausing && noFreeSlot(err)) return;
      const why: Reason = { reason: err instanceof Error ? err.message : String(err) };
      if (err instanceof ZipError) why.zip = { file: archive.file.name, code: err.code };
      this.progress.failures.push({ name: item.name, dir: item.dir, kind: item.kind, ...why });
      // A refusal that will repeat for every file (no storage left, signed
      // out, no permission, the zip gone) stops the run instead of burning
      // through it. A file damaged in the zip is only itself: the good ones
      // around it still go in, and the list names it at the end.
      if (!isOnlyThisFile(err) && (++this.consecutiveFailures >= STOP_AFTER || [401, 403, 413, 507].includes(statusOf(err)))) {
        this.stopReason ??= why;
      }
    }
    this.progress.done++;
    this.progress.doneBytes += item.entry.size;
    this.onProgress(this.progress);
  }

  private async readMeta(item: PlanItem): Promise<PhotoMeta | null> {
    try {
      return parseSidecar(await (await this.read(item.sidecar!)).text());
    } catch {
      // A damaged sidecar costs the date, never the photo.
      return null;
    }
  }

  /**
   * The entry's bytes, from another copy when this one is damaged. Google
   * writes an album photo into the year folder as well, and a zip may be
   * chosen next to its second download. The same size and CRC is all that
   * makes any copy good, so one that has them is this file.
   */
  private async read({ archive, entry }: EntryRef): Promise<Blob> {
    try {
      return await this.deps.readEntry(this.archives[archive].file, entry);
    } catch (err) {
      if (!isOnlyThisFile(err)) throw err;
      for (const copy of this.copiesOf(entry)) {
        if (copy.entry === entry) continue;
        try {
          return await this.deps.readEntry(this.archives[copy.archive].file, copy.entry);
        } catch { /* damaged as well, or its zip has gone */ }
      }
      throw err;
    }
  }

  /** Every entry of the chosen zips with this one's size and CRC. Looked up only once something is damaged. */
  private copiesOf(entry: ZipEntry): EntryRef[] {
    const same = (e: ZipEntry) => `${e.size}|${e.crc32}`;
    if (!this.copies) {
      this.copies = new Map();
      for (const [archive, { entries }] of this.archives.entries()) {
        for (const e of entries) {
          const known = this.copies.get(same(e));
          if (known) known.push({ archive, entry: e });
          else this.copies.set(same(e), [{ archive, entry: e }]);
        }
      }
    }
    return this.copies.get(same(entry)) ?? [];
  }

  /**
   * The id of a folder that files went into, for the record: a later import
   * asks whether that one is still there. '' when the server did not say,
   * which must not stop an import whose files are in.
   */
  private place(path: string): Promise<string> {
    let p = this.places.get(path);
    if (!p) this.places.set(path, p = this.folder(path).catch(() => ''));
    return p;
  }

  private folder(path: string): Promise<string> {
    let p = this.folders.get(path);
    if (!p) {
      p = this.withRetry(() => this.deps.ensureFolder(path, this.opts.destFolderId));
      // A failure is not cached: the next file in that folder tries again.
      p.catch(() => this.folders.delete(path));
      this.folders.set(path, p);
    }
    return p;
  }

  /**
 * Waits out the per-member upload ceiling; retries other errors twice.
 * The ceiling also counts uploads a closed or reloaded tab left unfinished,
 * which the server stops counting 10 minutes after they started, or 15 where
 * the member's role sets the ceiling, so the wait outlasts that. While other
 * files of this import hold slots only a pause ends it: those get done, however
 * large they are. An upload that meets the limit of requests in a minute waits
 * that out by itself first (UploadLine in upload.ts).
 */
  private async withRetry<T>(fn: () => Promise<T>): Promise<T> {
    let busy = 0;
    let failed = 0;
    for (;;) {
      try {
        return await fn();
      } catch (err) {
        if (noFreeSlot(err)) {
          const ours = [...this.uploading].some((tries) => tries.slot);
          if (this.pausing || (!ours && busy++ >= BUSY_WAITS)) throw err;
          await this.deps.sleep(3_000);
          continue;
        }
        const status = statusOf(err);
        const permanent = status >= 400 && status < 500 && status !== 408 && status !== 429;
        if (permanent || failed++ >= 2) throw err;
        await this.deps.sleep(failed === 1 ? 2_000 : 6_000);
      }
    }
  }

  private async flushMeta(all: boolean) {
    while (this.meta.length >= (all ? 1 : META_BATCH)) {
      const batch = this.meta.splice(0, META_BATCH);
      // Best effort: the photos are in; a lost batch costs dates, not files.
      try { await this.withRetry(() => this.deps.postMeta(batch)); } catch { /* counted as applied already; rare */ }
    }
  }
}
