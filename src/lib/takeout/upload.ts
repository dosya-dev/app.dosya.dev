/**
 * One file from a Takeout zip into dosya, through the same doors the upload
 * queue uses (lib/upload-runner.ts): a small file in a single request, a
 * larger one with init, then a PUT or resumable parts and complete. Kept apart
 * from the queue on purpose: an export is tens of thousands of files, and the
 * queue's dock and its persisted rows are built for a folder drop, not for
 * that.
 */
import { API_BASE } from '@/api/client';
import { humanizeApiError } from '@/api/error-copy';
import { t } from '@/lib/i18n';
import { fitsOneRequest, isConcurrencyLimit, isRoleLimit, retryAfterSeconds, runPool, sourceTimeHeaders, stillRunning, wrongDoor } from '@/lib/upload-runner';

/** Parts in flight per file. Peak memory is roughly this times part_size. */
const PART_CONCURRENCY = 3;
/** Rests of up to 5 s in a row on too many requests before a file fails: two minutes, as in the queue. */
const MAX_RESTS = 24;
/** Files in a row that init answers and the open door does not, before that door counts as gone. */
const GONE_AFTER = 5;
/** Waits before the end of an upload is asked for once more, in ms. */
const ASK_AGAIN = [2_000, 6_000];

const MIME: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  heic: 'image/heic', heif: 'image/heif', tif: 'image/tiff', tiff: 'image/tiff', bmp: 'image/bmp', avif: 'image/avif',
  mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/x-m4v', '3gp': 'video/3gpp', webm: 'video/webm', mkv: 'video/x-matroska',
  avi: 'video/x-msvideo', pdf: 'application/pdf', json: 'application/json', html: 'text/html', txt: 'text/plain', csv: 'text/csv',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  mbox: 'application/mbox', ics: 'text/calendar', vcf: 'text/vcard',
};

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export const mimeOf = (name: string) => MIME[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream';

/**
 * A refusal the server worded, or a failure we word (`status` 0). The status
 * lets the runner tell a full workspace from a blip worth another try; the
 * rest tells uploadBlob whether and how the same bytes can go again.
 */
export class UploadError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** The answer, when it was JSON. */
    readonly body: { code?: unknown } | null = null,
    /** The Retry-After header, in seconds. */
    readonly retryAfter: number | null = null,
    /** The answer bears the mark that the one-request door puts on each of its own. */
    readonly fromDoor = false,
  ) {
    super(message);
    this.name = 'UploadError';
  }
}

/** What the doors answer to an upload that goes well, as far as it is read here. */
interface Answer {
  file?: { id: string; size_bytes?: number };
  upload_url?: string;
  session_id?: string;
  resumable?: { part_size: number; total_parts: number; parallel_parts?: boolean } | null;
}

async function call(url: string, init: RequestInit): Promise<Answer> {
  const res = await fetch(url, { credentials: 'include', ...init })
    .catch(() => { throw new UploadError(t('common.error.networkErrorPleaseTryAgain'), 0); });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    const said = typeof data.error === 'string' && data.error ? humanizeApiError(data.error) : null;
    throw new UploadError(
      said ?? t('common.error.requestFailedErrstatusPleaseTryAgain', { errStatus: res.status }),
      res.status, data, retryAfterSeconds(res.headers.get('Retry-After')), res.headers.get('X-Dosya-Upload') === 'one-shot',
    );
  }
  return data;
}

/**
 * No free slot: as many uploads are under way as the workspace allows, or as
 * the person's role does, which says so with a 429. Another upload has to end
 * first, so this holds back only the file that asked. The rest keep going.
 */
export const noFreeSlot = (err: unknown): boolean => isConcurrencyLimit(err) || isRoleLimit(err);

/**
 * The line to the server, which all files of an import share: what one of them
 * finds out about it holds for the rest. One per run.
 */
export class UploadLine {
  /** Whether the server has the one-request door. Not set until a file has found out. */
  door?: 'open' | 'missing';
  /** A file is finding out. The others go the two-step way meanwhile, which works either way. */
  asking = false;
  /** Files in a row that init answered and the open door did not. */
  unheard = 0;
  /** The limit in the way counts every request, as that of a role does: it has refused bytes of an open upload. */
  everyRequest = false;
  /** The rests that are not over yet. */
  private readonly rests = new Set<Promise<void>>();

  /** The door has answered. */
  heard() {
    this.door = 'open';
    this.unheard = 0;
  }

  /**
   * A request of an upload. The server takes only so many that start or end one
   * in a minute, counted per person and not per file. So after one 429 every
   * file rests, or each would run into the next one, a small file only after
   * all its bytes are sent. The refused request left nothing behind: the very
   * same one goes again after the rest, and a large file does not send its
   * parts twice for it. How long and how often is the queue's rule (repeatLater).
   * A 429 about slots is another limit and goes to the caller, see noFreeSlot.
   *
   * `bytes`: the request carries bytes of an upload that init has let in. That
   * limit does not count these, so they go on while others rest. But a role can
   * have a limit that counts every request. Once one of these is refused it is
   * that limit, and all rest together.
   */
  async request(url: string, init: RequestInit, tries: Tries, bytes = false): Promise<Answer> {
    for (;;) {
      while (this.rests.size > 0 && (this.everyRequest || !bytes)) await Promise.all(this.rests);
      try {
        const answer = await call(url, init);
        tries.rests = 0;
        return answer;
      } catch (err) {
        const told = err instanceof UploadError && err.status === 429 && !noFreeSlot(err) ? err.retryAfter : null;
        if (told === null || told > 60) {
          tries.rests = 0;
          throw err;
        }
        tries.rests = (tries.rests ?? 0) + 1;
        if (tries.rests > MAX_RESTS) throw err;
        this.everyRequest ||= bytes;
        // Near its limit a role says to come back in a second, when there is room
        // for one request. Of the parts side by side most would go for nothing again.
        const seconds = bytes ? 5 : Math.min(told, 5);
        const rest: Promise<void> = sleep(seconds * 1000).then(() => { this.rests.delete(rest); });
        this.rests.add(rest);
      }
    }
  }
}

/** What the tries of one file have in common. The run makes one per file and hands the same one to every try. */
export interface Tries {
  /**
   * The server stores a key's file once and answers every repeat with the first
   * answer, so a file whose answer got lost is not stored twice.
   */
  key?: string;
  /** This file goes through init: it is too large for the one-request door, or there was no slot for it. */
  twoStep?: boolean;
  /** Rests it has sat out in a row. */
  rests?: number;
  /** Init has let this try in: it holds one of the slots until it ends. */
  slot?: boolean;
}

/**
 * The new file's id, unless the server counted fewer or more bytes than were
 * sent: that copy is not the file, so it must not pass for an import. The next
 * try needs a new key, or it would only be told of that copy again.
 */
function storedId(answer: Answer, sent: number, tries: Tries): string {
  const size = answer.file?.size_bytes;
  if (typeof size === 'number' && size !== sent) {
    tries.key = undefined;
    throw new UploadError(t('common.error.uploadFailed'), 0);
  }
  return answer.file?.id as string;
}

/**
 * Ends an upload whose parts are all there. When the answer to that gets lost
 * or breaks off, the file may be stored all the same, and asked again the
 * server answers with it. A new try of the file would send every byte once more
 * and leave a second version. That one is made when the server says that this
 * upload is over, so the first error is what the caller gets.
 */
async function finish(ask: () => Promise<Answer>): Promise<Answer> {
  let first: UploadError | undefined;
  for (let asked = 0; ; asked++) {
    try {
      return await ask();
    } catch (err) {
      if (!(err instanceof UploadError)) throw err;
      first ??= err;
      const refused = err.status >= 400 && err.status < 500;
      if (refused || asked === ASK_AGAIN.length) throw first;
      await sleep(ASK_AGAIN[asked]);
    }
  }
}

export interface UploadTarget {
  workspaceId: string;
  folderId: string | null;
  name: string;
  /** When the file last changed, for files.source_modified_at. 0 = unknown. */
  mtimeMs: number;
  /** Left out when there is only one try. */
  tries?: Tries;
}

/**
 * A small file in one request, the way uploadInOne does it for the queue.
 * Resolves to the server's answer, or to the reason why the file has to go
 * through init after all.
 */
async function uploadInOne(blob: Blob, target: UploadTarget, tries: Tries, line: UploadLine): Promise<Answer | 'no answer' | 'wrong door'> {
  const query = new URLSearchParams({ workspace_id: target.workspaceId, file_name: target.name });
  if (target.folderId) query.set('folder_id', target.folderId);
  let silent = 0;
  let waited = 0;
  let renewed = false;
  for (;;) {
    tries.key ??= crypto.randomUUID();
    try {
      const done = await line.request(`${API_BASE}/api/upload/file?${query}`, {
        method: 'PUT',
        headers: { 'Content-Type': mimeOf(target.name), ...sourceTimeHeaders(target.mtimeMs), 'X-Dosya-Idempotency-Key': tries.key },
        body: blob,
      }, tries);
      line.heard();
      return done;
    } catch (err) {
      if (!(err instanceof UploadError)) throw err;
      if (err.fromDoor) line.heard();

      // No answer: all that a browser says of a server that does not allow the
      // key (see neverLeft in upload-runner.ts), and also of a line that broke,
      // before the bytes left or after they arrived. The key makes it safe to
      // send them once more. When that has no answer either, init tells which
      // of the two it is.
      silent = err.status === 0 ? silent + 1 : 0;
      if (silent === 1) continue;
      if (silent === 2) return 'no answer';

      if (wrongDoor(err)) {
        if (err.status === 413) tries.twoStep = true;
        else line.door = 'missing';
        return 'wrong door';
      }

      // The first try with this key is still running: wait as told and ask
      // again, twice. Then it counts as dead and the file goes under a new key,
      // as it does at once when the server knows the key from another file.
      const running = stillRunning(err);
      if (running && waited < 2) {
        waited++;
        await sleep(err.retryAfter! * 1000);
        continue;
      }
      if ((running || err.body?.code === 'idempotency_key_reused') && !renewed) {
        renewed = true;
        tries.key = undefined;
        continue;
      }

      // Waiting for a free slot can take minutes and many tries. Init says no
      // before a byte is sent, the door only after all of them.
      if (noFreeSlot(err)) tries.twoStep = true;
      throw err;
    }
  }
}

/** Uploads `blob` and resolves to the new file's id. */
export async function uploadBlob(blob: Blob, target: UploadTarget, line = new UploadLine()): Promise<string> {
  const { tries = {} } = target;
  tries.slot = false;
  const small = fitsOneRequest(blob) && !tries.twoStep;
  // An older server does not have the one-request door. The first small file
  // finds out, or every one of tens of thousands would fail there first.
  const asks = small && !line.door && !line.asking;
  const mime = mimeOf(target.name);
  let init: Answer;
  let noAnswer = false;
  if (asks) line.asking = true;
  try {
    if (asks || (small && line.door === 'open')) {
      const done = await uploadInOne(blob, target, tries, line);
      if (typeof done === 'object') return storedId(done, blob.size, tries);
      noAnswer = done === 'no answer';
    }
    init = await line.request(`${API_BASE}/api/upload/init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspace_id: target.workspaceId, folder_id: target.folderId,
        file_name: target.name, file_size: blob.size, mime_type: mime, file_id: null,
      }),
    }, tries);
    // Init answers and the door did not: the line is up, so the door is missing.
    // One that has answered before may only be out of reach for this name, which
    // a firewall can read in the address: there it takes a few files in a row.
    if (noAnswer && (asks || ++line.unheard >= GONE_AFTER)) line.door = 'missing';
  } finally {
    if (asks) line.asking = false;
  }
  tries.slot = true;
  const times = sourceTimeHeaders(target.mtimeMs);

  if (!init.resumable) {
    const put = await line.request(`${API_BASE}${init.upload_url}`, {
      method: 'PUT', headers: { 'Content-Type': mime, ...times }, body: blob,
    }, tries, true);
    return storedId(put, blob.size, tries);
  }

  const { part_size: partSize, total_parts: totalParts, parallel_parts: prepared } = init.resumable;
  const sendPart = async (n: number) => {
    const start = (n - 1) * partSize;
    // Each part has its own two minutes: side by side they would use up the file's in a third of the time.
    await line.request(`${API_BASE}/api/upload/${init.session_id}/part/${n}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' },
      body: blob.slice(start, Math.min(start + partSize, blob.size)),
    }, {}, true);
  };
  const parts = Array.from({ length: totalParts }, (_, i) => i + 1);
  // Unless init has prepared it, the first part creates the multipart upload
  // server-side; parts racing it would each create their own (same reasoning as
  // upload-runner.ts).
  if (prepared !== true) await sendPart(parts.shift()!);
  await runPool(parts, PART_CONCURRENCY, sendPart, () => false);
  const done = await finish(() => line.request(`${API_BASE}/api/upload/${init.session_id}/complete`, { method: 'POST', headers: times }, tries));
  return storedId(done, blob.size, tries);
}
