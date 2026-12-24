import { API_BASE } from '@/api/client';
import { trackUpload } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { useUploads } from '@/stores/uploads';
import { createScheduler } from '@/lib/upload-scheduler';
import { getUserConcurrency, effectiveConcurrency } from '@/lib/upload-concurrency';
import type { UploadInput, UploadItem } from '@/lib/upload-types';
import { createAutoShareBatcher } from '@/lib/auto-share';
import { takeTurns } from '@/lib/bulk-run';

// File bytes live only here - never in the store or localStorage.
const fileMap = new Map<string, File>();
// In-flight XHRs per item, so cancel() can abort them. A multipart upload runs
// several parts at once, so one item can own more than one XHR at a time.
const activeXhr = new Map<string, Set<XMLHttpRequest>>();

/** Parts in flight per file. Peak memory is roughly this times part_size. */
export const PART_CONCURRENCY = 4;

/**
 * Files up to this size go in one request (uploadInOne), larger ones ask init
 * first. A small file then takes two round trips instead of three: the
 * browser's OPTIONS, which it sends for every new address and so for every
 * file either way, and the PUT. The price is that a refusal (no space, no
 * permission, signed out) is only heard once every byte has been sent. For a
 * small file that is nothing; 40 MB on a phone line would be a minute's upload
 * thrown away, and init says no at once.
 */
const ONE_REQUEST_MAX_BYTES = 8 * 1024 * 1024;

/** The longest rest after a refusal for too many requests in a minute, and how many of them make two minutes. */
const RATE_REST_MS = 5000;
const MAX_RATE_REPEATS = 24;

function trackXhr(id: string, xhr: XMLHttpRequest): void {
  let set = activeXhr.get(id);
  if (!set) {
    set = new Set();
    activeXhr.set(id, set);
  }
  set.add(xhr);
}

function untrackXhr(id: string, xhr: XMLHttpRequest): void {
  const set = activeXhr.get(id);
  if (!set) return;
  set.delete(xhr);
  if (set.size === 0) activeXhr.delete(id);
}
// How often a row went back to the queue on its own, by reason, so that none
// can wait for ever. Forgotten when it completes or is started by hand.
type RepeatReason = 'slots' | 'rate' | 'key';
const repeats = new Map<string, Partial<Record<RepeatReason, number>>>();
// Ids the user canceled - checked after every await so an in-flight async step
// (init/status/complete fetch, or the gap between parts) can't resurrect a
// canceled upload by overwriting its status.
const canceledIds = new Set<string>();
// Ids temporarily held out of the queue while they wait for their next try.
const heldIds = new Set<string>();
// Pauses of the whole queue that are still running (see pauseQueue).
let pauses = 0;
// The rest that the running uploads take together (see sendPatiently).
let resting: Promise<void> | null = null;
// Workspace max_concurrent_uploads (0 = unlimited); set by the Uploads page.
let wsCap = 0;
// Uploads the person's role takes at once, as far as its refusals have shown
// (see heedRoleLimit). Nothing tells the page this number beforehand.
let roleCap = Infinity;
let roleCapTimer: ReturnType<typeof setTimeout> | undefined;

export function setWorkspaceCap(cap: number | null | undefined): void {
  wsCap = cap ?? 0;
}

/** Part numbers (1-based) in [1..totalParts] that are not yet uploaded. */
export function missingPartNumbers(totalParts: number, uploaded: number[]): number[] {
  const done = new Set(uploaded);
  const out: number[] = [];
  for (let n = 1; n <= totalParts; n++) if (!done.has(n)) out.push(n);
  return out;
}

/** Total byte size of the given part numbers, honouring a short final part. */
export function bytesForParts(parts: number[], partSize: number, fileSize: number): number {
  return parts.reduce((sum, n) => {
    const start = (n - 1) * partSize;
    return sum + Math.max(0, Math.min(start + partSize, fileSize) - start);
  }, 0);
}

/**
 * Byte accounting for one multipart upload.
 *
 * Parts run concurrently and each XHR only ever knows its own progress, so the
 * item's total is the sum of three things: bytes already stored server-side
 * from a previous run, the exact size of parts this run has finished, and the
 * latest in-flight `loaded` of the parts still going. Reporting any one part's
 * absolute offset (what the serial version did) would make parallel parts
 * overwrite each other and send progress backwards.
 */
export class PartBytes {
  private done = 0;
  private live = new Map<number, number>();

  constructor(private readonly resumed: number) {}

  /** Record a part's latest in-flight byte count; returns the new total. */
  onProgress(part: number, loaded: number): number {
    this.live.set(part, loaded);
    return this.total();
  }

  /** Retire a finished part at its exact size; returns the new total. */
  onComplete(part: number, size: number): number {
    this.live.delete(part);
    this.done += size;
    return this.total();
  }

  total(): number {
    let sum = this.resumed + this.done;
    for (const loaded of this.live.values()) sum += loaded;
    return sum;
  }
}

/**
 * Run `items` through `run` with at most `limit` in flight.
 *
 * After the first failure no further items are started, and the error is
 * rethrown once the already-running ones settle - so a failed part can't leave
 * siblings racing on in the background. `shouldStop` lets a cancel short-circuit
 * the queue without being an error in its own right.
 */
export async function runPool<T>(
  items: T[],
  limit: number,
  run: (item: T) => Promise<void>,
  shouldStop: () => boolean = () => false,
): Promise<void> {
  let cursor = 0;
  let failure: unknown = null;
  const worker = async (): Promise<void> => {
    while (cursor < items.length && !failure && !shouldStop()) {
      const item = items[cursor++];
      try {
        await run(item);
      } catch (err) {
        failure ??= err;
      }
    }
  };
  const workers = Math.max(0, Math.min(limit, items.length));
  await Promise.all(Array.from({ length: workers }, worker));
  if (failure) throw failure;
}

const store = () => useUploads.getState();
const getItem = (id: string): UploadItem | undefined => store().items.find((x) => x.id === id);

/**
 * Mark an item done and tell the rest of the app a file landed. Pages that
 * show file listings (Files, Dashboard) listen for this instead of polling -
 * uploads run in the background, so the page that started one is often no
 * longer the page that needs refreshing.
 */
function markComplete(id: string, patch: Partial<UploadItem>): void {
  store().patchItem(id, { status: 'complete', progress: 100, ...patch });
  window.dispatchEvent(new Event('dosya:upload-complete'));
  const item = getItem(id);
  void enrolInGroup(item);
  // The workspace makes a share link for each uploaded file (the server said
  // so, see lib/auto-share.ts). Best-effort: the file is stored either way.
  if (item?.auto_share && item.fileId) void autoShare.add(item.fileId, item.fileName, item.auto_share_days);
}

/** One summary toast per batch of auto share links, raised once the queue is quiet. */
const autoShare = createAutoShareBatcher({
  isBusy: () => store().items.some((i) => i.status === 'queued' || i.status === 'uploading'),
});

/** The server's word on that link: in init's answer, or in the one-request upload's own. */
const autoShareOf = (
  answer: { auto_share_link?: unknown; auto_share_expires_in_days?: unknown },
): Pick<UploadItem, 'auto_share' | 'auto_share_days'> => ({
  auto_share: answer.auto_share_link === true,
  auto_share_days: typeof answer.auto_share_expires_in_days === 'number' ? answer.auto_share_expires_in_days : undefined,
});

const enrolInTurn = takeTurns();

/**
 * Uploads started from a group view still land in a real folder - a group is a
 * flat, folder-spanning collection, not a parent. Without this the file was
 * stored correctly but never appeared in the group the user uploaded it to, so
 * a completed upload looked like a lost one (a refresh didn't help, because the
 * file genuinely wasn't in the group).
 *
 * Best-effort: the file is already safely stored, so a failure here must not
 * turn a successful upload into a failed one. Only the request limit is waited
 * out: small files can land faster than the API takes these requests.
 */
async function enrolInGroup(item: UploadItem | undefined): Promise<void> {
  if (!item?.group_id || !item.fileId) return;
  try {
    await enrolInTurn(async () => {
      const res = await fetch(`${API_BASE}/api/groups/${item.group_id}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_id: item.fileId }),
      });
      if (res.status === 429) throw refusedBy(res, {}, '');
    });
    window.dispatchEvent(new Event('dosya:groups-changed'));
    // Re-announce completion so the files listing invalidates AGAIN, now that
    // the file is actually a member. markComplete fires upload-complete before
    // awaiting this, so the first invalidation refetched a group that did not
    // contain the file yet - without this the upload still looked lost in the
    // very view it was started from, which is the bug being fixed.
    window.dispatchEvent(new Event('dosya:upload-complete'));
  } catch { /* file is stored either way; it just won't be listed in the group */ }
}

function newId(i: number): string {
  return `up_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`;
}

// Smoothed upload speed (bytes/sec) per item - transient, never persisted.
const speedSamples = new Map<string, { bytes: number; time: number; ema: number }>();

function reportBytes(id: string, bytes: number, total: number): void {
  const now = Date.now();
  const prev = speedSamples.get(id);
  // Parts upload concurrently now, so this is called several times more often
  // than when they were serial - and patchItem writes localStorage every time.
  // Coalesce to ~1 update per 250ms per item. The wider sampling interval also
  // steadies the EMA rather than degrading it.
  if (prev && now - prev.time < 250) return;
  let ema = prev?.ema ?? 0;
  if (prev) {
    const dt = now - prev.time;
    const db = bytes - prev.bytes;
    if (dt > 0 && db >= 0) {
      const inst = (db / dt) * 1000; // bytes per second over this interval
      ema = ema > 0 ? ema * 0.6 + inst * 0.4 : inst; // exponential moving average
    }
  }
  speedSamples.set(id, { bytes, time: now, ema });
  store().patchItem(id, {
    bytesUploaded: bytes,
    progress: total > 0 ? Math.min(100, Math.round((bytes / total) * 100)) : 0,
    speedBps: ema,
  });
}

// The original file's mtime, declared so the server can show "Modified" as
// when the file really changed rather than when it was uploaded (the server
// stores it in files.source_modified_at, new files only). Browsers expose no
// creation time, so only the mtime header ever leaves here. lastModified 0 is
// the "no real mtime" fallback - omit the header rather than ship epoch zero.
export function sourceTimeHeaders(lastModifiedMs: number): Record<string, string> {
  const sec = Math.floor((lastModifiedMs ?? 0) / 1000);
  return sec > 0 ? { 'X-Dosya-Source-Mtime': String(sec) } : {};
}

/** What an upload door answers, as far as a refusal is read. */
interface Answer { ok?: unknown; code?: unknown; error?: string }

/**
 * A request to an upload door that did not go well. The message is what the
 * row shows; the rest decides whether, when and how the file is sent again.
 */
class RequestError extends Error {
  constructor(
    message: string,
    /** 0 when no answer came. */
    readonly status: number,
    /** The answer, when it was JSON. */
    readonly body: Answer | null,
    /** The Retry-After header, in seconds. */
    readonly retryAfter: number | null,
    /** Bytes the browser had reported as sent. */
    readonly sent = 0,
    /** The answer bears the mark that the one-request door puts on each of its own. */
    readonly fromDoor = false,
  ) {
    super(message);
  }
}

export const retryAfterSeconds = (raw: string | null): number | null =>
  (raw !== null && Number.isFinite(Number(raw)) ? Number(raw) : null);

const refusedBy = (res: Response, data: Answer, fallback: string): RequestError =>
  new RequestError(data.error ?? fallback, res.status, data, retryAfterSeconds(res.headers.get('Retry-After')));

// PUT with progress + abort. `onLoaded` gets the bytes sent so far for THIS
// request only - aggregating across parallel parts is the caller's job.
function xhrPut(
  id: string, url: string, body: Blob, contentType: string,
  onLoaded: (loaded: number) => void,
  headers: Record<string, string> = {},
): Promise<any> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    trackXhr(id, xhr);
    xhr.open('PUT', url);
    xhr.withCredentials = true;
    xhr.setRequestHeader('Content-Type', contentType);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    let lastTick = 0;
    let sent = 0;
    xhr.upload.onprogress = (e) => {
      sent = e.loaded;
      if (!e.lengthComputable) return;
      const now = Date.now();
      if (now - lastTick < 300) return;
      lastTick = now;
      onLoaded(e.loaded);
    };
    xhr.onload = () => {
      untrackXhr(id, xhr);
      let d: Answer | null = null;
      try { d = JSON.parse(xhr.responseText); } catch { /* not the API's own words: the status has to do */ }
      if (xhr.status >= 200 && xhr.status < 300 && d?.ok) resolve(d);
      else reject(new RequestError(
        d?.error ?? t('common.error.httpXhrstatus', { xhrStatus: xhr.status }),
        xhr.status, d, retryAfterSeconds(xhr.getResponseHeader('Retry-After')), sent,
        xhr.getResponseHeader('X-Dosya-Upload') === 'one-shot',
      ));
    };
    xhr.onerror = () => { untrackXhr(id, xhr); reject(new RequestError(t('common.error.networkError'), 0, null, null, sent)); };
    xhr.onabort = () => { untrackXhr(id, xhr); reject(new DOMException('Aborted', 'AbortError')); };
    xhr.send(body);
  });
}

async function initSession(item: UploadItem): Promise<any> {
  const res = await fetch(`${API_BASE}/api/upload/init`, {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      workspace_id: item.workspace_id, folder_id: item.folder_id,
      file_name: item.fileName, file_size: item.fileSize,
      mime_type: item.mimeType,
      // No region: a workspace's files all live in the workspace's own
      // location, so there is nothing here for a client to choose. The door
      // ignores a region even if one is sent.
      // Only present for version uploads; the server treats a null file_id as
      // "create a new file", which is the normal path.
      file_id: item.file_id ?? null,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) throw refusedBy(res, data, t('common.error.initFailedHttpResstatus', { resStatus: res.status }));
  return data;
}

// The key of a one-request upload has to be a real UUID, and a browser makes
// one only for a page that was served securely. Any deployed page is; one
// opened over plain http in development uploads the two-step way.
export const fitsOneRequest = (file: Blob): boolean =>
  file.size <= ONE_REQUEST_MAX_BYTES && typeof crypto.randomUUID === 'function';

/**
 * No answer, and not one byte reported as sent. That is all a browser says of
 * an API that does not allow the key's header (a release before it, or a
 * rollback): it asks first and never starts the upload. A connection that
 * breaks early looks the same, now and then even after every byte arrived
 * (Firefox), so one such failure alone proves nothing.
 */
const neverLeft = (err: unknown): boolean =>
  err instanceof RequestError && err.status === 0 && err.sent === 0;

/**
 * The door is not for this file: over its own limit, or not there at all. The
 * API says no to an address it does not know in the same words as to a folder
 * that is gone (a 404 with `ok: false`), so only the door's mark tells the two
 * apart.
 */
export const wrongDoor = (err: Pick<RequestError, 'status' | 'body' | 'fromDoor'>): boolean =>
  (err.status === 413 && err.body?.code === 'upload_one_shot_too_large')
  || ((err.status === 404 || err.status === 405) && !err.fromDoor);

/** An earlier try with the same key has not ended yet. */
export const stillRunning = (err: Pick<RequestError, 'status' | 'body' | 'retryAfter'>): boolean =>
  err.status === 409 && err.retryAfter !== null && err.body?.code === undefined;

/**
 * A small file in one request: the door judges it as init would, takes the
 * bytes and answers with the stored file. False when the file has to go
 * through init after all.
 *
 * Every try of an upload carries the same key: the server stores a key's file
 * once and answers a repeat with the first try's answer. So the key stays on
 * the row as long as some try may have got through without our hearing of it
 * (no answer, or a 5xx), and goes once the server has refused the only one.
 */
async function uploadInOne(id: string, file: File, item: UploadItem): Promise<boolean> {
  const query = new URLSearchParams({ workspace_id: item.workspace_id, file_name: item.fileName });
  if (item.folder_id) query.set('folder_id', item.folder_id);
  // Only for version uploads, as in initSession.
  if (item.file_id) query.set('file_id', item.file_id);
  const key = item.idempotency_key ?? crypto.randomUUID();
  /** Whether an earlier try with this key may have got through. */
  let unsure = item.idempotency_key !== undefined;
  // On the row, and so in storage, before the first byte leaves: a reload is
  // one more way to miss the answer.
  store().patchItem(id, { idempotency_key: key });
  const send = () => xhrPut(id, `${API_BASE}/api/upload/file?${query}`, file,
    file.type || 'application/octet-stream',
    (loaded) => reportBytes(id, loaded, file.size),
    { ...sourceTimeHeaders(file.lastModified), 'X-Dosya-Idempotency-Key': key });
  try {
    const done = await send().catch((err) => {
      if (!neverLeft(err)) throw err;
      unsure = true;
      return send();
    });
    if (bailIfCanceled(id)) return true;
    markComplete(id, { bytesUploaded: file.size, fileId: done.file?.id, ...autoShareOf(done) });
    return true;
  } catch (err) {
    if (!(err instanceof RequestError)) throw err;
    // Whatever comes next sends every byte again.
    store().patchItem(id, { progress: 0, bytesUploaded: 0, speedBps: 0 });
    // A refusal is about this try only: the rate limit and the sign-in check
    // answer before the door has looked for an earlier one under the key.
    const refused = err.status >= 400 && err.status < 500 && !stillRunning(err);
    if (refused && !unsure) store().patchItem(id, { idempotency_key: undefined });
    if (neverLeft(err) || wrongDoor(err)) return false;
    throw err;
  }
}

async function uploadParts(
  id: string, file: File, sessionId: string, partSize: number, totalParts: number,
  /** Init said `parallel_parts`: the server is ready for all of them at once. */
  prepared = false,
): Promise<void> {
  store().patchItem(id, { part_size: partSize, total_parts: totalParts });
  const already = getItem(id)?.uploaded_parts ?? [];
  const queue = missingPartNumbers(totalParts, already);
  const bytes = new PartBytes(bytesForParts(already, partSize, file.size));

  async function sendPart(n: number): Promise<void> {
    const start = (n - 1) * partSize;
    const chunk = file.slice(start, Math.min(start + partSize, file.size));
    const report = (loaded: number) => reportBytes(id, bytes.onProgress(n, loaded), file.size);
    await sendPatiently(id, () => xhrPut(id, `${API_BASE}/api/upload/${sessionId}/part/${n}`,
      chunk, 'application/octet-stream', report), () => report(0));
    // Read-then-patch, with no await between the two statements: concurrent
    // parts cannot interleave here, so no append can lose another's.
    const uploaded = [...(getItem(id)?.uploaded_parts ?? []), n];
    const total = bytes.onComplete(n, chunk.size);
    store().patchItem(id, {
      uploaded_parts: uploaded, bytesUploaded: total,
      progress: Math.min(100, Math.round((total / file.size) * 100)),
    });
  }

  // Unless init prepared it, the server creates the R2 multipart upload lazily,
  // on the first part it receives, deriving a fresh file id and r2_key in the
  // process. Parts racing that path each create their own MPU under their own
  // key; COALESCE keeps one of each and the losers' etags are unusable at
  // complete time. So the first part of such a session goes alone, and the rest
  // fan out only once r2_upload_id is persisted. A resumed session that holds a
  // part already has one and can fan out immediately. Same reasoning as
  // apps/cli/src/multipart.ts.
  if (!prepared && already.length === 0 && queue.length > 0) {
    await sendPart(queue.shift()!);
    if (bailIfCanceled(id)) return;
  }

  await runPool(queue, PART_CONCURRENCY, sendPart, () => canceledIds.has(id));
  if (bailIfCanceled(id)) return;
  const data = await sendPatiently(id, async () => {
    const res = await fetch(`${API_BASE}/api/upload/${sessionId}/complete`, {
      method: 'POST', credentials: 'include',
      headers: sourceTimeHeaders(file.lastModified),
    });
    const answer = await res.json().catch(() => ({}));
    if (!res.ok || !answer.ok) throw refusedBy(res, answer, t('common.error.completeFailedHttpResstatus', { resStatus: res.status }));
    return answer;
  });
  if (bailIfCanceled(id)) return;
  markComplete(id, { bytesUploaded: file.size, fileId: data?.file?.id });
  try { trackUpload(file.size); } catch { /* measurement is optional */ }
}

/**
 * The server has ended this upload for good: it does not know the session any
 * more, or it has thrown the parts away. That one it says only at the end,
 * because it still lists the parts then: there was no room for the file, or no
 * permission. Asking again never helps, only a new upload does. Not to be
 * mistaken for a server that is busy, which keeps the parts.
 */
const sessionGone = (err: unknown): boolean =>
  err instanceof RequestError && err.status === 404 && err.body?.code === 'upload_session_gone';

/** Go on with an earlier session. False when it is gone: the row has forgotten it then, and the file needs a new one. */
async function resumeSession(id: string, file: File, sessionId: string): Promise<boolean> {
  try {
    if (await resumeParts(id, file, sessionId)) return true;
  } catch (err) {
    if (!sessionGone(err)) throw err;
  }
  speedSamples.delete(id);
  store().patchItem(id, {
    session_id: null, part_size: null, total_parts: null, uploaded_parts: [],
    bytesUploaded: 0, progress: 0, speedBps: 0,
  });
  return false;
}

/** False when the server does not know the session. */
async function resumeParts(id: string, file: File, sessionId: string): Promise<boolean> {
  const res = await fetch(`${API_BASE}/api/upload/${sessionId}/status`, { credentials: 'include' });
  const s = await res.json().catch(() => ({}));
  if (res.status === 404 && s.ok === false) return false;
  if (!res.ok || !s.ok) throw refusedBy(res, s, t('common.error.couldNotReadUploadStatus'));
  if (bailIfCanceled(id)) return true;
  if (s.status === 'complete') {
    markComplete(id, { bytesUploaded: file.size });
    return true;
  }
  store().patchItem(id, {
    uploaded_parts: s.uploaded_parts ?? [],
    bytesUploaded: s.bytes_uploaded ?? 0,
  });
  await uploadParts(id, file, sessionId, s.part_size, s.total_parts);
  return true;
}

function handleError(id: string, err: unknown): void {
  if (err instanceof DOMException && err.name === 'AbortError') {
    store().patchItem(id, { status: 'canceled' });
    return;
  }
  store().patchItem(id, {
    status: 'error',
    error: err instanceof Error ? err.message : t('common.error.uploadFailed'),
  });
}

// The server refuses an upload when the workspace's max_concurrent_uploads is
// already saturated (e.g. other tabs). Recognise that message so we can wait
// and retry instead of surfacing it as a hard error.
export function isConcurrencyLimit(err: unknown): boolean {
  const m = err instanceof Error ? err.message.toLowerCase() : '';
  return m.includes('uploads in progress');
}

/**
 * Real backoff: hold the id OUT of the queue, then requeue. Setting 'queued'
 * alone would be re-picked immediately by the scheduler's post-settle pump(),
 * defeating the delay.
 */
function hold(id: string, ms: number): void {
  heldIds.add(id);
  store().patchItem(id, { status: 'queued', error: undefined });
  setTimeout(() => { heldIds.delete(id); scheduler.wake(); }, ms);
}

/**
 * Start nothing new for a while. The server counts requests per person, not
 * per file: after one 429 the rest of the queue would run into the next one,
 * each row only after it has sent its whole file.
 */
function pauseQueue(ms: number): void {
  pauses++;
  setTimeout(() => { pauses--; scheduler.wake(); }, ms);
}

/**
 * A role can limit how many uploads of a person run at once. It says so with a
 * 429 like the one about requests in a minute, but time alone does not help
 * here: another upload has to end first.
 */
export function isRoleLimit(err: unknown): boolean {
  return err instanceof Error && err.message.includes('concurrent-transfers limit');
}

/**
 * The role takes no more for now, so the uploads that are going fill it. Start
 * no more than that many: each further one would send its whole file only to be
 * turned away. Uploads of another tab or app count as well and end some day,
 * so after a minute the queue tries again how much there is room for.
 */
function heedRoleLimit(): void {
  roleCap = Math.max(1, store().items.filter((i) => i.status === 'uploading').length);
  clearTimeout(roleCapTimer);
  roleCapTimer = setTimeout(() => { roleCap = Infinity; scheduler.wake(); }, 60_000);
}

/** Too many requests in the last minute, and the server says when there is room again. */
const isRateLimit = (err: unknown): err is RequestError =>
  err instanceof RequestError && err.status === 429 && err.retryAfter !== null && err.retryAfter <= 60 && !isRoleLimit(err);

/**
 * A request of an upload that init has let in. A role can have a limit of
 * requests in a minute that counts these too. The server refuses such a
 * request before it stores anything, so the very same one goes again after a
 * rest. By way of the queue the row would ask for its status first, and that
 * takes the one place there was: a large file stood still until it ran out of
 * tries.
 *
 * The limit is one per person, so all running uploads rest together and
 * nothing new starts meanwhile. Five seconds, also when the server says one:
 * near its limit there is room for one request a second, and of the parts side
 * by side most would be sent for nothing. After two minutes without getting
 * through, the person has to know.
 */
async function sendPatiently<R>(id: string, send: () => Promise<R>, refused: () => void = () => {}): Promise<R> {
  for (let rests = 0; ; rests++) {
    while (resting) await resting;
    // Canceled in the meantime, or gone with everything else at a sign-out.
    if (canceledIds.has(id) || !getItem(id)) throw new DOMException('Aborted', 'AbortError');
    try {
      return await send();
    } catch (err) {
      if (!isRateLimit(err)) throw err;
      speedSamples.delete(id);
      refused();
      // Without the time to wait, which would start all of it over (repeatLater).
      if (rests === MAX_RATE_REPEATS) throw new RequestError(err.message, err.status, err.body, null, err.sent);
      if (!resting) {
        pauseQueue(RATE_REST_MS);
        resting = new Promise((resolve) => { setTimeout(() => { resting = null; resolve(); }, RATE_REST_MS); });
      }
    }
  }
}

/** For refusals that pass on their own: put the row back for a later try. False when the person has to see this one. */
function repeatLater(id: string, err: unknown): boolean {
  const nth = (why: RepeatReason): number => {
    const seen = repeats.get(id) ?? {};
    repeats.set(id, seen);
    return (seen[why] = (seen[why] ?? 0) + 1);
  };

  if (isConcurrencyLimit(err)) {
    if (nth('slots') > 5) return false;
    hold(id, 3000);
    return true;
  }
  if (!(err instanceof RequestError)) return false;

  // Too many requests in the last minute. The minute slides, so room for a few
  // more comes back every second: asking again soon keeps the queue moving,
  // sitting out the whole minute would halve it. After two minutes of that, or
  // when the limit is one that lasts longer, the person has to know. A role
  // that takes no more uploads at once answers the same way, and then only this
  // row waits.
  if (err.status === 429 && err.retryAfter !== null && err.retryAfter <= 60) {
    if (nth('rate') > MAX_RATE_REPEATS) return false;
    const ms = Math.min(err.retryAfter * 1000, RATE_REST_MS);
    hold(id, ms);
    if (isRoleLimit(err)) heedRoleLimit();
    else pauseQueue(ms);
    return true;
  }

  // The first try with this key is still running: wait as told and ask again,
  // twice. Then it counts as dead and the file goes under a new key, as it
  // does at once when the server knows the key from another file.
  const running = stillRunning(err);
  if (running || err.body?.code === 'idempotency_key_reused') {
    const n = nth('key');
    if (n > 3) return false;
    if (running && n < 3) {
      hold(id, err.retryAfter! * 1000);
      return true;
    }
    store().patchItem(id, { idempotency_key: undefined });
    hold(id, 0);
    return true;
  }
  return false;
}

// If the item was canceled during an await, finalize it as canceled and stop.
function bailIfCanceled(id: string): boolean {
  if (!canceledIds.has(id)) return false;
  canceledIds.delete(id);
  store().patchItem(id, { status: 'canceled', speedBps: 0 });
  fileMap.delete(id);
  speedSamples.delete(id);
  return true;
}

async function runOne(id: string): Promise<void> {
  const file = fileMap.get(id);
  const item = getItem(id);
  if (!file || !item) return;
  if (bailIfCanceled(id)) return;
  store().patchItem(id, { status: 'uploading', error: undefined }); // leaves the queued set synchronously
  try {
    const resuming = !!item.session_id && !!item.total_parts;
    if (resuming && await resumeSession(id, file, item.session_id!)) return;
    // Also for a session that is gone, and once: what goes wrong with the new
    // one is this try's end.
    if (bailIfCanceled(id)) return;
    if (!fitsOneRequest(file) || !(await uploadInOne(id, file, item))) {
      const init = await initSession(item);
      if (bailIfCanceled(id)) return;
      store().patchItem(id, { session_id: init.session_id, ...autoShareOf(init) });
      if (init.resumable) {
        await uploadParts(id, file, init.session_id, init.resumable.part_size, init.resumable.total_parts, init.resumable.parallel_parts === true);
      } else {
        const report = (loaded: number) => reportBytes(id, loaded, file.size);
        const putRes = await sendPatiently(id, () => xhrPut(id, `${API_BASE}${init.upload_url}`, file,
          file.type || 'application/octet-stream', report,
          sourceTimeHeaders(file.lastModified)), () => report(0));
        if (bailIfCanceled(id)) return;
        markComplete(id, { bytesUploaded: file.size, fileId: putRes?.file?.id });
      }
    }
  } catch (err) {
    if (canceledIds.has(id)) {
      // Canceled mid-transfer (e.g. XHR abort) - finalize as canceled, not error.
      canceledIds.delete(id);
      store().patchItem(id, { status: 'canceled' });
    } else if (!repeatLater(id, err)) {
      handleError(id, err);
    }
  } finally {
    if (getItem(id)?.status === 'complete') {
      fileMap.delete(id);
      repeats.delete(id);
      speedSamples.delete(id);
    }
    updateUnloadGuard();
  }
}

const scheduler = createScheduler({
  getQueuedIds: () => store().items.filter((i) => i.status === 'queued' && !heldIds.has(i.id)).map((i) => i.id),
  getConcurrency: () => (pauses > 0 ? 0 : Math.min(roleCap, effectiveConcurrency(getUserConcurrency(), wsCap))),
  runOne,
});

/**
 * Queue rows for a batch, each with its OWN destination folder.
 *
 * Split out from enqueue() and exported so the folder-upload path - where every
 * file in one batch can land somewhere different - is testable without waking
 * the scheduler. Ids are assigned across the whole batch, so two files from
 * different folders can never collide on one.
 */
export function buildQueueItems(
  files: { file: File; folder_id: string | null; relativePath?: string }[],
  input: UploadInput,
): UploadItem[] {
  return files.map(({ file, folder_id, relativePath }, i) => {
    const id = newId(i);
    fileMap.set(id, file);
    return {
      id, session_id: null, fileName: file.name, fileSize: file.size, fileModified: file.lastModified,
      mimeType: file.type || 'application/octet-stream',
      workspace_id: input.workspace_id, folder_id,
      file_id: input.file_id ?? null,
      group_id: input.group_id ?? null,
      ...(relativePath ? { relativePath } : {}),
      status: 'queued', progress: 0, bytesUploaded: 0,
      part_size: null, total_parts: null, uploaded_parts: [],
    };
  });
}

function start(items: UploadItem[]): void {
  if (items.length === 0) return;
  store().addItems(items);
  updateUnloadGuard();
  scheduler.wake();
}

export function enqueue(files: File[] | FileList, input: UploadInput): void {
  start(buildQueueItems(
    Array.from(files).map((file) => ({ file, folder_id: input.folder_id })),
    input,
  ));
}

/**
 * Queue a folder tree: one bucket of files per destination folder, as produced
 * by groupByFolder(). `input.folder_id` still applies to the root bucket.
 * `pathOf` names each file's folder path in the upload, for the queue's tree.
 */
export function enqueueByFolder(
  groups: Map<string | null, File[]>,
  input: UploadInput,
  pathOf?: (file: File) => string,
): number {
  const flat: { file: File; folder_id: string | null; relativePath?: string }[] = [];
  for (const [folder_id, files] of groups) {
    for (const file of files) flat.push({ file, folder_id, relativePath: pathOf?.(file) });
  }
  start(buildQueueItems(flat, input));
  return flat.length;
}

/**
 * Queue files the pre-screen refused as error rows carrying the reason, so a
 * refusal is visible in the dock and on the Uploads page next to everything
 * else, and can be retried (the File stays in memory) or removed. Nothing is
 * started: the scheduler only ever picks up `queued` rows.
 */
export function enqueueRejected(
  rejected: { file: File; reason: string }[],
  input: UploadInput,
): void {
  if (rejected.length === 0) return;
  const items = buildQueueItems(
    rejected.map(({ file }) => ({ file, folder_id: input.folder_id })),
    input,
  ).map((item, i) => ({ ...item, status: 'error' as const, error: rejected[i].reason }));
  store().addItems(items);
}

export function cancel(id: string): void {
  canceledIds.add(id);
  heldIds.delete(id);
  const xhrs = activeXhr.get(id);
  // Abort every in-flight part, not just one - a multipart upload has several.
  // Each abort triggers onabort → AbortError → status 'canceled'.
  if (xhrs?.size) for (const xhr of Array.from(xhrs)) xhr.abort();
  else store().patchItem(id, { status: 'canceled', speedBps: 0 });
  fileMap.delete(id);
  speedSamples.delete(id);
  updateUnloadGuard();
}

/** Abort every in-flight upload - used by logout so no XHR outlives the session. */
export function cancelAll(): void {
  for (const id of Array.from(activeXhr.keys())) cancel(id);
}

/** Retry an errored item whose File is still in memory (no re-pick needed). */
export function retry(id: string): void {
  const item = getItem(id);
  if (!item || !fileMap.has(id)) return;
  canceledIds.delete(id);
  repeats.delete(id);
  store().patchItem(id, { status: 'queued', error: undefined });
  updateUnloadGuard();
  scheduler.wake();
}

/**
 * Whether this tab still holds the file's bytes, and so whether a retry can do
 * anything at all. False after a reload: the queue is persisted, the File
 * objects are not. The UI asks so it can disable a control rather than
 * silently ignore the click.
 */
export function canRetry(id: string): boolean {
  return fileMap.has(id);
}

/**
 * Retry every failed row at once. Rows whose File is still in memory go back
 * to the queue; a failure that survived a reload has no bytes to send, so the
 * store parks it as `interrupted` - the state whose row action is "Resume" via
 * a file re-pick - keeping the reason it failed.
 */
export function retryAllFailed(): void {
  const { requeued } = store().retryAllFailed(canRetry);
  for (const id of requeued) {
    canceledIds.delete(id);
    repeats.delete(id);
  }
  updateUnloadGuard();
  if (requeued.length > 0) scheduler.wake();
}

/** Resume an interrupted item by re-selecting the same file. */
export function resumeWithFile(id: string, file: File): { ok: boolean; error?: string } {
  const item = getItem(id);
  if (!item) return { ok: false, error: t('common.error.uploadNotFound') };
  if (file.name !== item.fileName || file.size !== item.fileSize) {
    return { ok: false, error: t('common.error.thatFileDoesNotMatchNameOrSizeDiffers') };
  }
  fileMap.set(id, file);
  canceledIds.delete(id);
  repeats.delete(id);
  const isMultipart = !!item.total_parts && !!item.session_id;
  store().patchItem(id, {
    status: 'queued',
    error: undefined,
    // Multipart resumes from server-tracked parts; single-PUT restarts clean.
    session_id: isMultipart ? item.session_id : null,
    bytesUploaded: isMultipart ? item.bytesUploaded : 0,
    progress: isMultipart ? item.progress : 0,
    uploaded_parts: isMultipart ? item.uploaded_parts : [],
    // The same file: if its last try did get through, the key finds it stored.
    // One that was edited since is a new upload, for which the old key would
    // bring back the old file's answer and lose the edit.
    idempotency_key: file.lastModified === item.fileModified ? item.idempotency_key : undefined,
    fileModified: file.lastModified,
  });
  updateUnloadGuard();
  scheduler.wake();
  return { ok: true };
}

// ── beforeunload guard ───────────────────────────────────────
// Warn before a reload/close while bytes are actively transferring.
let unloadBound = false;
function onBeforeUnload(e: BeforeUnloadEvent) { e.preventDefault(); e.returnValue = ''; }
function updateUnloadGuard(): void {
  const active = store().items.some((i) => i.status === 'uploading' || i.status === 'queued');
  if (active && !unloadBound) {
    window.addEventListener('beforeunload', onBeforeUnload);
    unloadBound = true;
  } else if (!active && unloadBound) {
    window.removeEventListener('beforeunload', onBeforeUnload);
    unloadBound = false;
  }
}

// Hydrate persisted items on first import (marks in-flight → interrupted).
store().hydrate();
