/**
 * A stand-in for the upload doors of dosya's API, for the tests of the
 * importer. It keeps the rules the importer leans on: a key stores its file
 * once and answers every repeat with the first answer, a refusal frees the
 * key, parts that race the first one are lost unless init has prepared the
 * upload, one that has ended answers with its file when it is ended again, and
 * a person has only so many uploads at once and in a minute.
 */
export interface Answer { status: number; body?: unknown; headers?: Record<string, string> }

/**
 * What becomes of a request that does not simply go well.
 *   lost:    it was carried out, but its answer never came back;
 *   cut:     it was carried out, but its answer broke off after the headers;
 *   blocked: the browser never sent it (no line, or a header the server does not allow).
 */
export type Fate = Answer | 'lost' | 'cut' | 'blocked';

export type Door = 'init' | 'file' | 'put' | 'part' | 'complete';

export interface Sent {
  /** Date.now() at the start. */
  at: number;
  door: Door;
  method: string;
  url: URL;
  headers: Headers;
  body: Blob | string | null;
  credentials: RequestCredentials | undefined;
  /** Of the answer; none when none came back. */
  status?: number;
}

export const refusal = (status: number, error: string, more: object = {}, headers: Record<string, string> = {}): Answer =>
  ({ status, body: { ok: false, error, ...more }, headers });
/** The one-request door puts its mark on every answer of its own, a refusal included. */
export const fromDoor = (answer: Answer): Answer => ({ ...answer, headers: { ...answer.headers, 'X-Dosya-Upload': 'one-shot' } });

export const STILL_RUNNING = fromDoor(refusal(409, 'An upload with this idempotency key is in progress', {}, { 'Retry-After': '5' }));
export const REUSED = fromDoor(refusal(409, 'This idempotency key was already used for a different file. Send a new key.', { code: 'idempotency_key_reused' }));
export const TOO_LARGE = fromDoor(refusal(413, 'Files over 4 MB use /api/upload/init', { code: 'upload_one_shot_too_large' }));
export const tooMany = (seconds: number) => refusal(429, 'Too many requests', {}, { 'Retry-After': String(seconds) });
/** No free slot: the workspace's limit on uploads at once, and the one a role can have. */
export const SLOTS_FULL = refusal(400, 'You have 3 uploads in progress. Wait for them to finish before starting more.', { error_code: 'concurrent_upload_limit' });
export const ROLE_FULL = refusal(429, 'This role has exceeded its concurrent-transfers limit', {}, { 'Retry-After': '5' });

interface Session { name: string; folder: string | null; size: number; parts: number; prepared: boolean; begun: boolean; arrived: Map<number, number>; ended?: Answer }

const doorOf = (path: string): Door => {
  if (path === '/api/upload/init') return 'init';
  if (path === '/api/upload/file') return 'file';
  if (path.endsWith('/complete')) return 'complete';
  if (path.includes('/part/')) return 'part';
  if (/^\/api\/upload\/upl_\d+$/.test(path)) return 'put';
  throw new Error(`the importer has no business at ${path}`);
};

export class UploadApi {
  /** Every request the importer made, in order, the ones that never left the browser included. */
  readonly sent: Sent[] = [];
  /** Every file or version the server holds. */
  readonly stored: { id: string; name: string; folder: string | null; size: number }[] = [];
  /** Fates of the coming requests at a door. A null goes well, and so does everything after them. */
  readonly next: Record<Door, (Fate | null)[]> = { init: [], file: [], put: [], part: [], complete: [] };
  /** The fate of every request at a door once `next` has run out. */
  readonly always: Partial<Record<Door, Fate>> = {};
  /** Bytes the server loses of the coming files. */
  readonly loses: number[] = [];
  /** Set to have init open a resumable upload. */
  parts: { part_size: number; parallel_parts?: boolean } | null = null;
  /** How long a request takes. */
  latency: (request: Sent) => number = () => 0;
  /** Uploads the person may start in a minute, and may have under way. */
  perMinute = Infinity;
  slots = Infinity;
  /** Whose limit `perMinute` is. That of a role counts every request, the bytes of an open upload too. */
  everyRequest = false;
  /** The answer when no slot is free. */
  slotsFull = SLOTS_FULL;

  private sessions = new Map<string, Session>();
  private answers = new Map<string, Answer>();
  private running = 0;
  private minute = { start: 0, count: 0, before: 0 };

  get log(): string[] { return this.sent.map((r) => `${r.method} ${r.url.pathname}`); }
  at(door: Door): Sent[] { return this.sent.filter((r) => r.door === door); }
  keys(): string[] { return this.at('file').map((r) => r.headers.get('X-Dosya-Idempotency-Key')!); }

  readonly fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input), 'https://api.example');
    const request: Sent = {
      at: Date.now(), door: doorOf(url.pathname), method: init.method ?? 'GET', url,
      headers: new Headers(init.headers), body: (init.body ?? null) as Blob | string | null, credentials: init.credentials,
    };
    this.sent.push(request);
    const coming = this.next[request.door];
    const fate = coming.length > 0 ? coming.shift() : this.always[request.door];
    if (fate === 'blocked') throw new TypeError('Failed to fetch');
    const answer = await (typeof fate === 'object' && fate ? this.wait(request, fate) : this.carryOut(request));
    if (fate === 'lost') throw new TypeError('Failed to fetch');
    request.status = answer.status;
    const text = answer.body === undefined ? null : JSON.stringify(answer.body);
    return new Response(fate === 'cut' ? text!.slice(0, 20) : text, { status: answer.status, headers: answer.headers });
  };

  private async wait(request: Sent, answer: Answer): Promise<Answer> {
    const ms = this.latency(request);
    if (ms > 0) await new Promise((r) => setTimeout(r, ms));
    return answer;
  }

  private async carryOut(request: Sent): Promise<Answer> {
    const { door, url, headers, body } = request;
    // The limiter sits in front of the doors, so its no does not bear the mark. It lets the bytes of an open upload pass.
    if ((this.everyRequest || (door !== 'put' && door !== 'part')) && this.overTheMinute()) return this.wait(request, tooMany(Math.ceil((60_000 - (Date.now() % 60_000)) / 1000)));

    if (door === 'init') {
      const asked = JSON.parse(String(body)) as { file_name: string; folder_id: string | null; file_size: number };
      if (this.running >= this.slots) return this.wait(request, this.slotsFull);
      this.running++;
      const id = `upl_${this.sessions.size + 1}`;
      const parts = this.parts ? Math.ceil(asked.file_size / this.parts.part_size) : 0;
      this.sessions.set(id, {
        name: asked.file_name, folder: asked.folder_id, size: asked.file_size, parts,
        prepared: this.parts?.parallel_parts === true, begun: false, arrived: new Map(),
      });
      return this.wait(request, {
        status: 201,
        body: { ok: true, session_id: id, upload_url: `/api/upload/${id}`, resumable: this.parts && { ...this.parts, total_parts: parts }, auto_share_link: true },
      });
    }

    if (door === 'file') {
      const key = headers.get('X-Dosya-Idempotency-Key')!;
      const first = this.answers.get(key);
      if (first) return this.wait(request, fromDoor({ ...first, status: 200, headers: { 'X-Dosya-Idempotent-Replay': 'true' } }));
      if (this.running >= this.slots) return this.wait(request, fromDoor(this.slotsFull));
      this.running++;
      const answer = this.store(url.searchParams.get('file_name')!, url.searchParams.get('folder_id'), (body as Blob).size);
      this.answers.set(key, answer);
      await this.wait(request, answer);
      this.running--;
      return fromDoor(answer);
    }

    const [, , , id, , n] = url.pathname.split('/');
    const session = this.sessions.get(id)!;
    if (door === 'part') {
      // The first part makes the upload the others belong to.
      const counts = session.prepared || !session.begun;
      session.begun = true;
      const answer = await this.wait(request, { status: 200, body: { ok: true } });
      if (counts) session.arrived.set(Number(n), (body as Blob).size);
      session.prepared = true;
      return answer;
    }
    if (door === 'complete' && session.arrived.size < session.parts) {
      return this.wait(request, refusal(400, `Only ${session.arrived.size} of ${session.parts} parts uploaded. Upload remaining parts before completing.`));
    }
    if (door === 'complete' && session.ended) return this.wait(request, { ...session.ended, status: 200 });
    const size = door === 'put' ? (body as Blob).size : [...session.arrived.values()].reduce((a, b) => a + b, 0);
    session.ended = this.store(session.name, session.folder, size);
    const answer = await this.wait(request, session.ended);
    this.running--;
    return answer;
  }

  private store(name: string, folder: string | null, size: number): Answer {
    const file = { id: `file_${this.stored.length + 1}`, name, folder, size: size - (this.loses.shift() ?? 0) };
    this.stored.push(file);
    // What the importer has never acted on is offered all the same.
    return { status: 201, body: { ok: true, file: { id: file.id, name, size_bytes: file.size }, auto_share_link: true } };
  }

  /** As the API counts: the last minute fades while this one fills. */
  private overTheMinute(): boolean {
    const now = Date.now();
    const start = now - (now % 60_000);
    if (start !== this.minute.start) {
      this.minute = { start, count: 0, before: start - this.minute.start === 60_000 ? this.minute.count : 0 };
    }
    if (this.minute.count + this.minute.before * (1 - (now - start) / 60_000) + 1 > this.perMinute) return true;
    this.minute.count++;
    return false;
  }
}
