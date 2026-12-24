import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const toast = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn(), error: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast }));

import { enqueue, retry, retryAllFailed, cancel, resumeWithFile, PART_CONCURRENCY } from './upload-runner';
import { useUploads } from '@/stores/uploads';
import { loadAndHydrate } from '@/lib/upload-persistence';
import type { UploadItem } from '@/lib/upload-types';

/**
 * What the runner puts on the wire, against a stand-in for the API's upload
 * doors. The stand-in keeps the rules the runner leans on: a key stores its
 * file once and answers every repeat with the first answer, a refusal frees
 * the key, and a part that arrives before the multipart upload exists is lost.
 */
const MB = 1024 * 1024;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

interface Answer { status: number; body?: unknown; headers?: Record<string, string> }
/**
 * What becomes of one PUT.
 *   lost:    everything arrived, the answer did not;
 *   unseen:  the same, and the browser had not reported a byte yet;
 *   blocked: the browser never sent it (the server does not allow a header);
 *   hang:    no answer until the test gives one or the runner aborts.
 */
type Fate = Answer | 'lost' | 'unseen' | 'blocked' | 'hang';

interface Sent { url: URL; headers: Record<string, string>; body: Blob; xhr: FakeXhr }

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Answer => ({ status, body, headers });
const refusal = (status: number, error: string, more: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  json(status, { ok: false, error, ...more }, headers);
/** The one-request door puts its mark on every answer of its own, a refusal included. */
const fromDoor = (answer: Answer): Answer => ({ ...answer, headers: { ...answer.headers, 'X-Dosya-Upload': 'one-shot' } });
const STILL_RUNNING = refusal(409, 'An upload with this idempotency key is in progress', {}, { 'Retry-After': '5' });
const TOO_MANY = refusal(429, 'Too many requests', {}, { 'Retry-After': '42' });
const ROLE_FULL = refusal(429, 'This role has exceeded its concurrent-transfers limit', {}, { 'Retry-After': '5' });
const ROLE_BUSY = refusal(429, 'This role has exceeded its requests-per-minute limit', {}, { 'Retry-After': '1' });
const SLOTS_FULL = refusal(400, 'You have 3 uploads in progress. Wait for them to finish before starting more.', { error_code: 'concurrent_upload_limit' });

class FakeServer {
  /** Requests in the order they arrived: "PUT /api/upload/file", "POST /api/upload/init", ... */
  log: string[] = [];
  puts: Sent[] = [];
  /** Names of the files the server holds, one entry per stored file or version. */
  stored: string[] = [];
  /** Fates of the coming one-request uploads and of the coming PUTs to a session; the rest go well. */
  fates: Fate[] = [];
  sessionFates: Fate[] = [];
  /** The fate of a part each time it comes, or of its next tries. */
  partFates: Record<number, Fate | Fate[]> = {};
  /** Answers of the coming `init` calls; the rest open a session. */
  inits: Answer[] = [];
  completes: Answer[] = [];
  /** Answers of the coming requests that put a file into a group; the rest go well. */
  groups: Answer[] = [];
  resumable: Record<string, unknown> | null = null;
  /** Fields a stored file's answer carries beside `file`. */
  extra: Record<string, unknown> = {};
  uploadedParts: number[] = [];
  /** What the server says about a session that is not whole. */
  sessionState = 'uploading';
  /** Sessions the server has deleted: it does not know them when asked for their status. */
  forgotten: string[] = [];
  private answers = new Map<string, Answer>();
  private files = 0;

  oneRequest(): Sent[] { return this.puts.filter((p) => p.url.pathname === '/api/upload/file'); }
  keys(): string[] { return this.oneRequest().map((p) => p.headers['x-dosya-idempotency-key']); }
  parts(): number[] { return this.puts.map((p) => Number(/\/part\/(\d+)$/.exec(p.url.pathname)?.[1])).filter((n) => n > 0); }

  private store(name: string): Answer {
    this.stored.push(name);
    return json(201, { ok: true, file: { id: `file_${++this.files}`, name }, ...this.extra });
  }

  /** The answer of a PUT, and what the browser makes of it. */
  put(sent: Sent): void {
    const { url, headers, xhr } = sent;
    const path = url.pathname;
    const part = Number(/\/part\/(\d+)$/.exec(path)?.[1] ?? 0);
    const one = path === '/api/upload/file';
    const ofPart = this.partFates[part];
    const fate = one ? this.fates.shift() : !part ? this.sessionFates.shift() : Array.isArray(ofPart) ? ofPart.shift() : ofPart;
    if (fate === 'blocked') { xhr.fail(); return; }
    this.log.push(`PUT ${path}`);
    this.puts.push(sent);
    if (fate === 'hang') return;
    if (fate !== 'unseen') xhr.progress(sent.body.size);
    if (fate && typeof fate === 'object') { xhr.answer(fate); return; }
    const answer = part ? this.takePart(part) : this.storeOnce(one ? headers['x-dosya-idempotency-key'] : null, url.searchParams.get('file_name') ?? 'session');
    if (fate) xhr.fail(); else xhr.answer(one ? fromDoor(answer) : answer);
  }

  takePart(n: number): Answer {
    this.uploadedParts.push(n);
    return json(200, { ok: true });
  }

  private storeOnce(key: string | null, name: string): Answer {
    const first = key ? this.answers.get(key) : undefined;
    if (first) return { ...first, status: 200, headers: { 'X-Dosya-Idempotent-Replay': 'true' } };
    const answer = this.store(name);
    if (key) this.answers.set(key, answer);
    return answer;
  }

  fetch = async (input: unknown, init: RequestInit = {}): Promise<Response> => {
    const path = new URL(String(input), 'https://api.test').pathname;
    this.log.push(`${init.method ?? 'GET'} ${path}`);
    const reply = ({ status, body, headers }: Answer) => new Response(JSON.stringify(body), { status, headers });
    if (path === '/api/upload/init') {
      return reply(this.inits.shift() ?? json(201, { ok: true, session_id: 'upl_1', upload_url: '/api/upload/upl_1', resumable: this.resumable }));
    }
    if (path.endsWith('/status')) {
      if (this.forgotten.includes(path.split('/')[3])) return reply(refusal(404, 'Upload session not found'));
      const { part_size, total_parts } = this.resumable as { part_size: number; total_parts: number };
      return reply(json(200, {
        ok: true, status: this.sessionState, part_size, total_parts,
        uploaded_parts: [...this.uploadedParts], bytes_uploaded: this.uploadedParts.length * part_size,
      }));
    }
    if (path.endsWith('/complete')) return reply(this.completes.shift() ?? this.store('parts'));
    if (path.startsWith('/api/groups/')) return reply(this.groups.shift() ?? json(200, { ok: true }));
    if (path.endsWith('/share')) return reply(json(201, { ok: true, link: { url: `https://dosya.dev/s/${path.split('/')[3]}` } }));
    return reply(json(404, { ok: false, error: `unexpected ${path}` }));
  };
}

let server: FakeServer;

class FakeXhr {
  upload: { onprogress?: (e: { lengthComputable: boolean; loaded: number; total: number }) => void } = {};
  onload?: () => void;
  onerror?: () => void;
  onabort?: () => void;
  status = 0;
  responseText = '';
  withCredentials = false;
  aborted = false;
  private url = '';
  private method = '';
  private headers: Record<string, string> = {};
  private answered: Record<string, string> = {};
  private body = new Blob([]);
  private over = false;

  open(method: string, url: string) { this.method = method; this.url = url; }
  setRequestHeader(k: string, v: string) { this.headers[k.toLowerCase()] = v; }
  getResponseHeader(k: string) { return this.answered[k.toLowerCase()] ?? null; }
  send(body: Blob) {
    expect(this.method).toBe('PUT');
    expect(this.withCredentials).toBe(true);
    this.body = body;
    void Promise.resolve().then(() => {
      if (!this.over) server.put({ url: new URL(this.url, 'https://api.test'), headers: this.headers, body, xhr: this });
    });
  }
  abort() { if (this.over) return; this.over = true; this.aborted = true; this.onabort?.(); }

  /** The browser's side, called by the server or by a test. */
  progress(loaded: number) {
    if (this.body.size > 0) this.upload.onprogress?.({ lengthComputable: true, loaded, total: this.body.size });
  }
  answer({ status, body, headers = {} }: Answer) {
    if (this.over) return;
    this.over = true;
    this.status = status;
    this.responseText = typeof body === 'string' ? body : JSON.stringify(body);
    this.answered = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    this.onload?.();
  }
  fail() { if (this.over) return; this.over = true; this.onerror?.(); }
}

const rows = (): UploadItem[] => useUploads.getState().items;
const row = (name = 'a.txt'): UploadItem => rows().find((r) => r.fileName === name)!;
/** Let everything that needs no clock happen, then move the clock. */
const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const file = (size: number, name = 'a.txt', lastModified = 1_700_000_000_000) =>
  new File([new Uint8Array(size)], name, { type: 'text/plain', lastModified });
const INPUT = { workspace_id: 'ws_1', folder_id: 'fld_1' };

beforeEach(() => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  localStorage.clear();
  useUploads.setState({ items: [] });
  server = new FakeServer();
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
  vi.stubGlobal('fetch', server.fetch);
});

afterEach(async () => {
  // The queue is one per page: leave no slot taken and no wait running.
  for (const r of rows()) if (r.status === 'queued' || r.status === 'uploading') cancel(r.id);
  await vi.runAllTimersAsync();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  toast.success.mockReset();
});

describe('a small file goes in one request', () => {
  it('sends the file itself, with its name and place in the address, and is done with the answer', async () => {
    const landed = vi.fn();
    window.addEventListener('dosya:upload-complete', landed);
    enqueue([file(1000)], INPUT);
    await pass();
    window.removeEventListener('dosya:upload-complete', landed);

    expect(server.log).toEqual(['PUT /api/upload/file']);
    const [put] = server.puts;
    expect(Object.fromEntries(put.url.searchParams)).toEqual({ workspace_id: 'ws_1', file_name: 'a.txt', folder_id: 'fld_1' });
    expect(put.body.size).toBe(1000);
    expect(put.headers['content-type']).toBe('text/plain');
    expect(put.headers['x-dosya-source-mtime']).toBe('1700000000');
    expect(put.headers['x-dosya-idempotency-key']).toMatch(UUID_V4);
    expect(row()).toMatchObject({ status: 'complete', progress: 100, bytesUploaded: 1000, fileId: 'file_1' });
    expect(landed).toHaveBeenCalledTimes(1);
  });

  it.each([
    [0, ['PUT /api/upload/file']],
    [8 * MB, ['PUT /api/upload/file']],
    [8 * MB + 1, ['POST /api/upload/init', 'PUT /api/upload/upl_1']],
  ])('%i bytes: %j', async (size, log) => {
    enqueue([file(size)], INPUT);
    await pass();
    expect(server.log).toEqual(log);
    expect(row()).toMatchObject({ status: 'complete', bytesUploaded: size });
  });

  it.each([
    'a&b=c.txt', 'a+b c.txt', '100%25 #1?.txt', 'ünïcödé.txt', 'e\u0301 combining.txt', '😀 日本語.txt', '..;x=1.txt',
  ])('the name %j arrives as it is', async (name) => {
    enqueue([file(1, name)], INPUT);
    await pass();
    expect(server.puts[0].url.searchParams.get('file_name')).toBe(name);
    expect(server.stored).toEqual([name]);
  });

  it('leaves out what is empty: no folder at the top, no file_id for a new file', async () => {
    enqueue([file(1)], { workspace_id: 'ws_1', folder_id: null });
    await pass();
    expect([...server.puts[0].url.searchParams.keys()].sort()).toEqual(['file_name', 'workspace_id']);
  });

  it('names the file it replaces when it is a new version', async () => {
    enqueue([file(1)], { ...INPUT, file_id: 'file_old' });
    await pass();
    expect(server.puts[0].url.searchParams.get('file_id')).toBe('file_old');
  });

  it('gives every file its own key', async () => {
    enqueue([file(1, 'a.txt'), file(1, 'b.txt'), file(1, 'c.txt')], INPUT);
    await pass();
    expect(new Set(server.keys()).size).toBe(3);
  });

  it('goes the two-step way where the browser cannot make a key', async () => {
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
    enqueue([file(1)], INPUT);
    await pass();
    expect(server.log).toEqual(['POST /api/upload/init', 'PUT /api/upload/upl_1']);
    expect(row().status).toBe('complete');
  });

  it('shows progress while it runs and stops the moment it is canceled', async () => {
    server.fates = ['hang'];
    enqueue([file(4 * MB)], INPUT);
    await pass();
    const seen: number[] = [];
    for (const mb of [1, 2, 3]) {
      await pass(400);
      server.puts[0].xhr.progress(mb * MB);
      seen.push(row().progress);
    }
    expect(seen).toEqual([25, 50, 75]);
    expect(row()).toMatchObject({ status: 'uploading', bytesUploaded: 3 * MB });

    cancel(row().id);
    await pass(60_000);
    expect(server.puts[0].xhr.aborted).toBe(true);
    expect(row().status).toBe('canceled');
    expect(server.log).toEqual(['PUT /api/upload/file']);
  });
});

describe('the automatic share link', () => {
  const shares = () => server.log.filter((l) => l.endsWith('/share'));

  it("is asked for when the upload's own answer offers it, with one toast for the batch", async () => {
    server.extra = { auto_share_link: true, auto_share_expires_in_days: 7 };
    enqueue([file(1, 'a.txt'), file(1, 'b.txt')], INPUT);
    await pass();
    expect(row('a.txt')).toMatchObject({ status: 'complete', auto_share: true, auto_share_days: 7 });
    expect(shares()).toEqual(['POST /api/files/file_1/share', 'POST /api/files/file_2/share']);
    await pass(1000);
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.success.mock.calls[0][0]).toBe('2 share links created');
  });

  it('waits with the toast until a file that is being held is through as well', async () => {
    server.extra = { auto_share_link: true };
    server.fates = [SLOTS_FULL];
    enqueue([file(1, 'a.txt'), file(1, 'b.txt')], INPUT);
    await pass(2000);
    expect(row('b.txt').status).toBe('complete');
    expect(toast.success).not.toHaveBeenCalled();
    await pass(4000);
    expect(shares()).toHaveLength(2);
    expect(toast.success).toHaveBeenCalledTimes(1);
  });

  it('is asked for after a repeat that found the file stored', async () => {
    server.extra = { auto_share_link: true };
    server.fates = ['lost'];
    enqueue([file(1)], INPUT);
    await pass();
    expect(shares()).toEqual([]);
    retry(row().id);
    await pass();
    expect(shares()).toEqual(['POST /api/files/file_1/share']);
  });

  it.each([{}, { auto_share_link: false }])('is not asked for when the answer says %j', async (extra) => {
    server.extra = extra;
    enqueue([file(1)], INPUT);
    await pass();
    expect(row()).toMatchObject({ status: 'complete', auto_share: false });
    expect(shares()).toEqual([]);
  });
});

describe('an upload started from a group', () => {
  const GROUP = 'POST /api/groups/grp_1';
  const changed = vi.fn();
  beforeEach(() => { changed.mockReset(); window.addEventListener('dosya:groups-changed', changed); });
  afterEach(() => { window.removeEventListener('dosya:groups-changed', changed); });

  it('is put into the group once the file is there', async () => {
    enqueue([file(1)], { ...INPUT, group_id: 'grp_1' });
    await pass();
    expect(server.log).toEqual(['PUT /api/upload/file', GROUP]);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  // The file used to be stored and then missing from the group it was dropped on.
  it('waits at the request limit, and says that the group changed when it has', async () => {
    server.groups = [TOO_MANY, TOO_MANY];
    enqueue([file(1)], { ...INPUT, group_id: 'grp_1' });
    await pass();
    expect(row().status).toBe('complete');
    expect(changed).not.toHaveBeenCalled();
    await pass(10_000);
    expect(server.log).toEqual(['PUT /api/upload/file', GROUP, GROUP, GROUP]);
    expect(changed).toHaveBeenCalledTimes(1);
  });
});

describe('a try whose end nobody knows', () => {
  it('fails the row, and the retry with the same key finds the file stored: one file, not two', async () => {
    server.fates = ['lost'];
    enqueue([file(1000)], INPUT);
    await pass(60_000);
    expect(row()).toMatchObject({ status: 'error', error: 'Network error' });
    expect(server.keys()).toHaveLength(1);

    retry(row().id);
    await pass();
    expect(row()).toMatchObject({ status: 'complete', fileId: 'file_1' });
    expect(new Set(server.keys()).size).toBe(1);
    expect(server.stored).toEqual(['a.txt']);
  });

  it.each([500, 503])('a %i keeps the key as well', async (status) => {
    server.fates = [refusal(status, 'Could not start the upload', {}, { 'Retry-After': '30' })];
    enqueue([file(1000)], INPUT);
    await pass();
    expect(row()).toMatchObject({ status: 'error', error: 'Could not start the upload' });
    retry(row().id);
    await pass();
    expect(row().status).toBe('complete');
    expect(new Set(server.keys()).size).toBe(1);
  });

  // The limiter and the sign-in check answer before anyone looks at the key,
  // so their no is not about the try that may have got through.
  it.each([
    ['too many requests', TOO_MANY],
    ['signed out', refusal(401, 'Not authenticated')],
  ])('keeps the key when the next try is turned away at the gate: %s', async (_why, answer) => {
    server.fates = ['lost', answer];
    enqueue([file(1000)], INPUT);
    await pass();
    retry(row().id);
    await pass(5000);
    expect(server.keys().length).toBeGreaterThan(1);
    // The first wait ends by itself, a sign-in needs the person again.
    if (row().status === 'error') retry(row().id);
    await pass();
    expect(row()).toMatchObject({ status: 'complete', fileId: 'file_1' });
    expect(server.keys()).toHaveLength(3);
    expect(new Set(server.keys()).size).toBe(1);
    expect(server.stored).toEqual(['a.txt']);
  });

  it('keeps the key over a reload, for the same file only', async () => {
    server.fates = ['lost', 'lost', 'lost'];
    enqueue([file(1000)], INPUT);
    await pass();
    const [key] = server.keys();

    // A new page: the rows come back from storage, the bytes do not.
    useUploads.setState({ items: loadAndHydrate() });
    expect(resumeWithFile(row().id, file(1000)).ok).toBe(true);
    await pass();
    expect(server.keys()).toEqual([key, key]);

    // Edited since, by chance to the same size: the old answer would hide the edit.
    useUploads.setState({ items: loadAndHydrate() });
    expect(resumeWithFile(row().id, file(1000, 'a.txt', 1_700_000_999_000)).ok).toBe(true);
    await pass();
    expect(server.keys()[2]).toMatch(UUID_V4);
    expect(server.keys()[2]).not.toBe(key);

    // From then on the edited file is the one the row knows.
    useUploads.setState({ items: loadAndHydrate() });
    expect(resumeWithFile(row().id, file(1000, 'a.txt', 1_700_000_999_000)).ok).toBe(true);
    await pass();
    expect(server.keys()[3]).toBe(server.keys()[2]);
    expect(row().status).toBe('complete');
    expect(server.stored).toHaveLength(2);
  });
});

describe('a refusal', () => {
  it.each([
    ['no permission', refusal(403, "You don't have upload permission in this workspace")],
    ['no space', refusal(400, 'Storage limit reached', { code: 'quota_exceeded' })],
    ['a file larger than the role may send', refusal(413, 'This role does not permit files larger than 500 bytes (max_file_size_bytes)')],
    ['signed out', refusal(401, 'Not authenticated')],
    ['a newer version', refusal(409, 'version_conflict', { current_version: 4 })],
    ['a folder that is gone', refusal(404, 'Destination folder not found')],
    ['beaten by another upload', refusal(409, 'Another upload of this file finished first; upload it again')],
    ['a limit that ends tomorrow', refusal(429, 'This role has exceeded its daily egress limit', {}, { 'Retry-After': '40000' })],
  ])('%s: is final, is not tried the slow way, and the next try is a new upload', async (_why, answer) => {
    server.fates = [fromDoor(answer)];
    enqueue([file(1000)], INPUT);
    await pass(60_000);
    expect(server.log).toEqual(['PUT /api/upload/file']);
    expect(row()).toMatchObject({ status: 'error', error: (answer.body as { error: string }).error, progress: 0, bytesUploaded: 0 });

    retry(row().id);
    await pass();
    expect(row().status).toBe('complete');
    const [first, second] = server.keys();
    expect(second).toMatch(UUID_V4);
    expect(second).not.toBe(first);
  });
});

describe('answers about the key', () => {
  it('waits as told while the first try is still running, twice, then uploads under a new key', async () => {
    server.fates = [STILL_RUNNING, STILL_RUNNING, STILL_RUNNING];
    enqueue([file(1000)], INPUT);
    await pass();
    expect(row()).toMatchObject({ status: 'queued', progress: 0, bytesUploaded: 0 });
    await pass(4900);
    expect(server.keys()).toHaveLength(1);
    await pass(100);
    expect(server.keys()).toHaveLength(2);
    await pass(5100);
    expect(server.keys()).toHaveLength(4);
    const [a, b, c, d] = server.keys();
    expect([b, c]).toEqual([a, a]);
    expect(d).toMatch(UUID_V4);
    expect(d).not.toBe(a);
    expect(row().status).toBe('complete');
    expect(server.stored).toHaveLength(1);
  });

  it('takes the first try\'s answer when it finishes during the wait', async () => {
    server.fates = ['lost', STILL_RUNNING];
    enqueue([file(1000)], INPUT);
    await pass();
    retry(row().id);
    await pass(5000);
    expect(row()).toMatchObject({ status: 'complete', fileId: 'file_1' });
    expect(server.keys()).toHaveLength(3);
    expect(new Set(server.keys()).size).toBe(1);
    expect(server.stored).toHaveLength(1);
  });

  it('a canceled wait sends nothing more', async () => {
    server.fates = [STILL_RUNNING];
    enqueue([file(1000)], INPUT);
    await pass(1000);
    cancel(row().id);
    await pass(60_000);
    expect(row().status).toBe('canceled');
    expect(server.keys()).toHaveLength(1);
  });

  it('makes a new key at once when the old one named another file, and gives up when that never ends', async () => {
    const reused = refusal(409, 'This idempotency key was already used for a different file. Send a new key.', { code: 'idempotency_key_reused' });
    server.fates = [reused];
    enqueue([file(1, 'a.txt')], INPUT);
    await pass(100);
    expect(row().status).toBe('complete');
    expect(new Set(server.keys()).size).toBe(2);

    server.fates = Array(50).fill(reused);
    enqueue([file(1, 'b.txt')], INPUT);
    await pass(60_000);
    expect(row('b.txt').status).toBe('error');
    expect(server.keys().length).toBeLessThan(10);
  });
});

describe('back to the two-step way', () => {
  it.each([
    ['too large for this door', fromDoor(refusal(413, 'Files over 4 MB use /api/upload/init', { code: 'upload_one_shot_too_large' }))],
    // What the API says to an address it does not know: a refusal like any other, only without the door's mark.
    ['a server without this door, 404', refusal(404, 'Not found')],
    ['a server without this door, 405', { status: 405, body: '' }],
  ])('%s: once, for this file', async (_why, answer) => {
    server.fates = [answer];
    server.inits = [json(201, { ok: true, session_id: 'upl_1', upload_url: '/api/upload/upl_1', resumable: null, auto_share_link: true, auto_share_expires_in_days: 30 })];
    enqueue([file(1000)], INPUT);
    await pass();
    expect(server.log.slice(0, 3)).toEqual(['PUT /api/upload/file', 'POST /api/upload/init', 'PUT /api/upload/upl_1']);
    expect(row()).toMatchObject({ status: 'complete', auto_share: true, auto_share_days: 30 });
  });

  it('a server that does not allow the key yet: asks twice, then uploads the old way', async () => {
    server.fates = ['blocked', 'blocked'];
    enqueue([file(1000)], INPUT);
    await pass();
    expect(server.fates).toEqual([]);
    expect(server.log).toEqual(['POST /api/upload/init', 'PUT /api/upload/upl_1']);
    expect(row().status).toBe('complete');
  });

  it('a connection that broke before the browser saw a byte leave: the same key finds the file stored', async () => {
    server.fates = ['unseen'];
    enqueue([file(1000)], INPUT);
    await pass();
    expect(server.log).toEqual(['PUT /api/upload/file', 'PUT /api/upload/file']);
    expect(new Set(server.keys()).size).toBe(1);
    expect(row()).toMatchObject({ status: 'complete', fileId: 'file_1' });
    expect(server.stored).toEqual(['a.txt']);
  });

  it('and still does when the repeat is turned away first', async () => {
    server.fates = ['unseen', TOO_MANY];
    enqueue([file(1000)], INPUT);
    await pass(5000);
    expect(server.keys()).toHaveLength(3);
    expect(new Set(server.keys()).size).toBe(1);
    expect(row()).toMatchObject({ status: 'complete', fileId: 'file_1' });
    expect(server.stored).toEqual(['a.txt']);
  });

  it('says so when the old way fails too', async () => {
    server.fates = ['blocked', 'blocked'];
    server.inits = [refusal(403, "You don't have upload permission in this workspace")];
    enqueue([file(1000)], INPUT);
    await pass(60_000);
    expect(server.log).toEqual(['POST /api/upload/init']);
    expect(row()).toMatchObject({ status: 'error', error: "You don't have upload permission in this workspace" });
  });
});

describe('a full server', () => {
  it('waits for a slot and starts from zero, five times at most', async () => {
    server.fates = Array(6).fill(SLOTS_FULL);
    enqueue([file(1000)], INPUT);
    await pass();
    expect(row()).toMatchObject({ status: 'queued', progress: 0, bytesUploaded: 0, error: undefined });
    await pass(15_000);
    expect(server.oneRequest()).toHaveLength(6);
    expect(row()).toMatchObject({ status: 'error', error: 'You have 3 uploads in progress. Wait for them to finish before starting more.' });
  });

  it.each([
    ['Retry', () => retry(row().id)],
    ['Retry all failed', () => retryAllFailed()],
  ])('has every wait again when the person starts it once more: %s', async (_how, again) => {
    server.fates = Array(7).fill(SLOTS_FULL);
    enqueue([file(1000)], INPUT);
    await pass(15_000);
    expect(row().status).toBe('error');
    again();
    await pass();
    expect(row()).toMatchObject({ status: 'queued', error: undefined });
    await pass(3000);
    expect(row().status).toBe('complete');
  });

  it('a 429 holds back the whole queue, not only its own row, and nothing fails', async () => {
    const names = Array.from({ length: 8 }, (_, i) => `f${i}.txt`);
    server.fates = [TOO_MANY, TOO_MANY, TOO_MANY];
    enqueue(names.map((n) => file(1, n)), INPUT);
    await pass(4900);
    // Three run at a time: three were refused, and none of the other five was burnt on the same answer.
    expect(server.oneRequest()).toHaveLength(3);
    expect(rows().map((r) => r.status)).toEqual(Array(8).fill('queued'));
    await pass(100);
    expect(rows().map((r) => r.status)).toEqual(Array(8).fill('complete'));
    expect(server.stored.sort()).toEqual(names);
  });

  it('a role that takes two uploads at once holds back the third, and the two keep going', async () => {
    const names = Array.from({ length: 6 }, (_, i) => `f${i}.txt`);
    server.fates = ['hang', 'hang', ROLE_FULL];
    enqueue(names.map((n) => file(1, n)), INPUT);
    await pass();
    expect(rows().map((r) => r.status)).toEqual(['uploading', 'uploading', 'queued', 'queued', 'queued', 'queued']);
    // Nothing is sent only to be turned away while the two are going, not even after the wait.
    await pass(30_000);
    expect(server.oneRequest()).toHaveLength(3);
    // One of them ends, and the next one starts at once.
    server.fates = ['hang'];
    server.oneRequest()[0].xhr.answer(json(201, { ok: true, file: { id: 'file_x', name: 'f0.txt' } }));
    await pass();
    expect(rows().map((r) => r.status)).toEqual(['complete', 'uploading', 'uploading', 'queued', 'queued', 'queued']);
    expect(server.oneRequest()).toHaveLength(4);
    server.oneRequest()[3].xhr.answer(json(201, { ok: true, file: { id: 'file_y', name: 'f2.txt' } }));
    await pass();
    expect(rows().map((r) => r.status)).toEqual(['complete', 'uploading', 'complete', 'complete', 'complete', 'complete']);
    expect(server.oneRequest()).toHaveLength(7);
  });

  it('tries after a minute whether the role takes more again', async () => {
    server.fates = ['hang', 'hang', ROLE_FULL, 'hang'];
    enqueue(['a', 'b', 'c', 'd'].map((n) => file(1, n)), INPUT);
    await pass(59_000);
    expect(server.oneRequest()).toHaveLength(3);
    await pass(1000);
    expect(server.oneRequest()).toHaveLength(4);
    expect(rows().map((r) => r.status)).toEqual(['uploading', 'uploading', 'uploading', 'queued']);
  });

  it('asks one file at a time while something else fills the role, and says so after two minutes', async () => {
    server.fates = Array(200).fill(ROLE_FULL);
    enqueue(['a', 'b', 'c'].map((n) => file(1, n)), INPUT);
    await pass(4900);
    expect(server.oneRequest()).toHaveLength(3);
    await pass(30 * 60_000);
    expect(rows().map((r) => [r.status, r.error])).toEqual(Array(3).fill(['error', 'This role has exceeded its concurrent-transfers limit']));
    expect(server.oneRequest()).toHaveLength(75);
  });

  it('gives up on a 429 that never ends', async () => {
    server.fates = Array(200).fill(TOO_MANY);
    enqueue([file(1)], INPUT);
    await pass(5 * 60_000);
    expect(row()).toMatchObject({ status: 'error', error: 'Too many requests' });
    const tries = server.oneRequest().length;
    await pass(5 * 60_000);
    expect(server.oneRequest()).toHaveLength(tries);
  });

  it('waits the same way when init or complete of a large file meets the limit', async () => {
    server.resumable = { part_size: 5 * MB, total_parts: 2 };
    server.inits = [TOO_MANY];
    server.completes = [TOO_MANY];
    enqueue([file(10 * MB)], INPUT);
    await pass();
    expect(row()).toMatchObject({ status: 'queued', error: undefined });
    await pass(5000);
    // Every part is stored: only the last word waits, and the bar does not fall back.
    expect(row()).toMatchObject({ status: 'uploading', progress: 100, uploaded_parts: [1, 2] });
    await pass(5000);
    expect(row().status).toBe('complete');
    expect(server.parts()).toEqual([1, 2]);
  });
});

describe('a role that may send only so many requests in a minute', () => {
  const SIZE = 11 * MB;
  const SIX_PARTS = { part_size: 2 * MB, total_parts: 6, parallel_parts: true };
  const asked = (what: string) => server.log.filter((l) => l.endsWith(what)).length;

  it('a refused part goes again by itself after a rest, and so does the end of the upload', async () => {
    server.resumable = SIX_PARTS;
    server.partFates = { 2: [ROLE_BUSY, ROLE_BUSY], 4: [ROLE_BUSY] };
    server.completes = [ROLE_BUSY];
    enqueue([file(SIZE)], INPUT);
    await pass();
    // What was sent for nothing is not shown as sent.
    const inBytes = () => server.uploadedParts.reduce((sum, n) => sum + (n === 6 ? MB : 2 * MB), 0);
    expect(server.uploadedParts).not.toContain(2);
    expect(row()).toMatchObject({ status: 'uploading', bytesUploaded: inBytes(), speedBps: 0 });
    const sent = server.puts.length;
    await pass(4900);
    expect(server.puts).toHaveLength(sent);
    await pass(15_000);
    expect(row()).toMatchObject({ status: 'complete', progress: 100 });
    expect([...server.uploadedParts].sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(server.parts().filter((n) => n === 2)).toHaveLength(3);
    // One session, and not one request to ask how it stands.
    expect([asked('/init'), asked('/status'), asked('/complete')]).toEqual([1, 0, 2]);
  });

  it('nothing new starts while the parts rest', async () => {
    server.resumable = SIX_PARTS;
    server.partFates = { 3: [ROLE_BUSY] };
    server.fates = ['hang', 'hang'];
    enqueue([file(SIZE), file(1, 'b'), file(1, 'c'), file(1, 'd')], INPUT);
    await pass();
    server.oneRequest()[0].xhr.answer(json(201, { ok: true, file: { id: 'file_b', name: 'b' } }));
    await pass(4900);
    expect(rows().map((r) => r.status)).toEqual(['uploading', 'complete', 'uploading', 'queued']);
    await pass(100);
    expect(row('d').status).toBe('complete');
  });

  it('the bytes of an upload in one piece go again too, without another session', async () => {
    server.sessionFates = [ROLE_BUSY, ROLE_BUSY];
    enqueue([file(9 * MB)], INPUT);
    await pass();
    expect(row()).toMatchObject({ status: 'uploading', progress: 0, bytesUploaded: 0 });
    await pass(10_000);
    expect(row()).toMatchObject({ status: 'complete', progress: 100 });
    expect(server.puts).toHaveLength(3);
    expect(asked('/init')).toBe(1);
  });

  it('two minutes without getting through, and the person hears of it; Retry goes on with what is missing', async () => {
    server.resumable = SIX_PARTS;
    server.partFates = { 5: ROLE_BUSY };
    enqueue([file(SIZE)], INPUT);
    await pass(119_000);
    expect(row().status).toBe('uploading');
    await pass(2000);
    expect(row()).toMatchObject({ status: 'error', error: 'This role has exceeded its requests-per-minute limit' });
    const tries = server.puts.length;
    await pass(10 * 60_000);
    expect(server.puts).toHaveLength(tries);
    expect(server.parts().filter((n) => n === 5)).toHaveLength(25);

    server.puts = [];
    server.partFates = {};
    retry(row().id);
    await pass();
    expect(server.parts()).toEqual([5]);
    expect(row().status).toBe('complete');
  });

  it.each([
    ['a cancel', () => cancel(row().id), 'canceled'],
    ['a sign-out', () => useUploads.getState().reset(), undefined],
  ])('%s ends the rest: nothing is sent after it', async (_what, leave, status) => {
    server.resumable = SIX_PARTS;
    server.partFates = { 1: ROLE_BUSY, 2: ROLE_BUSY, 3: ROLE_BUSY, 4: ROLE_BUSY };
    enqueue([file(SIZE)], INPUT);
    await pass(1000);
    expect(server.puts).toHaveLength(4);
    leave();
    await pass(60_000);
    expect(server.puts).toHaveLength(4);
    expect(row()?.status).toBe(status);
    expect(asked('/complete')).toBe(0);
  });
});

describe('the parts of a large file', () => {
  const SIZE = 11 * MB;
  const SIX_PARTS = { part_size: 2 * MB, total_parts: 6 };
  /** Holds every part until the test lets it go, so that what runs side by side can be seen. */
  const holdParts = () => { for (let n = 1; n <= 6; n++) server.partFates[n] = 'hang'; };
  const finish = async (n: number) => {
    const sent = server.puts.find((p) => p.url.pathname.endsWith(`/part/${n}`))!;
    await pass(400);
    sent.xhr.progress(sent.body.size);
    sent.xhr.answer(server.takePart(n));
    await pass();
  };

  it('all go at once when the server has prepared the upload', async () => {
    server.resumable = { ...SIX_PARTS, parallel_parts: true };
    holdParts();
    enqueue([file(SIZE)], INPUT);
    await pass();
    expect(server.parts()).toEqual([1, 2, 3, 4]);
    expect(server.parts()).toHaveLength(PART_CONCURRENCY);

    const seen: number[] = [row().bytesUploaded];
    for (const n of [3, 1, 4, 2, 6, 5]) {
      expect(server.log.filter((l) => l.endsWith('/complete'))).toEqual([]);
      await finish(n);
      seen.push(row().bytesUploaded);
    }
    expect(server.parts()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen.at(-1)).toBe(SIZE);
    expect(server.log.at(-1)).toBe('POST /api/upload/upl_1/complete');
    expect(row()).toMatchObject({ status: 'complete', progress: 100 });
  });

  it.each([{}, { parallel_parts: false }])('the first goes alone when the server says %j', async (more) => {
    server.resumable = { ...SIX_PARTS, ...more };
    holdParts();
    enqueue([file(SIZE)], INPUT);
    await pass();
    expect(server.parts()).toEqual([1]);
    await finish(1);
    expect(server.parts()).toEqual([1, 2, 3, 4, 5]);
  });

  it('one that fails lets the running ones end, starts no other and does not complete; the retry sends the rest at once', async () => {
    server.resumable = { ...SIX_PARTS, parallel_parts: true };
    holdParts();
    enqueue([file(SIZE)], INPUT);
    await pass();
    server.puts[1].xhr.answer(refusal(500, 'Part 2 was not stored'));
    await pass();
    expect(row().status).toBe('uploading');
    for (const n of [1, 3, 4]) await finish(n);
    expect(server.parts()).toEqual([1, 2, 3, 4]);
    expect(row()).toMatchObject({ status: 'error', error: 'Part 2 was not stored' });
    expect(server.log.filter((l) => l.endsWith('/complete'))).toEqual([]);

    server.puts = [];
    server.partFates = {};
    retry(row().id);
    await pass();
    expect(server.parts()).toEqual([2, 5, 6]);
    expect(row().status).toBe('complete');
  });

  it('a session that is resumed without a part sends the first alone', async () => {
    server.resumable = { ...SIX_PARTS, parallel_parts: true };
    for (const n of [1, 2, 3, 4]) server.partFates[n] = refusal(500, 'Not stored');
    enqueue([file(SIZE)], INPUT);
    await pass();
    expect(row().status).toBe('error');

    server.puts = [];
    holdParts();
    retry(row().id);
    await pass();
    expect(server.parts()).toEqual([1]);
  });

  it('a cancel stops them all', async () => {
    server.resumable = { ...SIX_PARTS, parallel_parts: true };
    holdParts();
    enqueue([file(SIZE)], INPUT);
    await pass();
    cancel(row().id);
    await pass(60_000);
    expect(server.puts.map((p) => p.xhr.aborted)).toEqual([true, true, true, true]);
    expect(row().status).toBe('canceled');
    expect(server.log.filter((l) => l.endsWith('/complete'))).toEqual([]);
  });
});

describe('a large upload whose session the server has ended for good', () => {
  const SIZE = 25 * MB;
  const FULL = refusal(413, 'Storage is full', { code: 'upload_quota_exceeded' });
  const GONE = refusal(404, 'Upload session is no longer available - start the upload again', { code: 'upload_session_gone' });
  const opened = (id: string) => json(201, { ok: true, session_id: id, upload_url: `/api/upload/${id}`, resumable: server.resumable });
  const inits = () => server.log.filter((l) => l === 'POST /api/upload/init').length;
  const partsOf = (id: string) => server.puts.filter((p) => p.url.pathname.startsWith(`/api/upload/${id}/part/`)).length;

  /** All parts arrive, and then there is no room for the file: the server throws the parts away. */
  async function refusedAtTheEnd() {
    server.resumable = { part_size: 10 * MB, total_parts: 3, parallel_parts: true };
    server.inits = [opened('upl_1'), opened('upl_2'), opened('upl_3')];
    server.completes = [FULL, GONE];
    enqueue([file(SIZE)], INPUT);
    await pass();
    expect(row()).toMatchObject({ status: 'error', error: 'Storage is full', session_id: 'upl_1' });
    server.sessionState = 'failed';
  }

  it('is sent again as a new upload by one press of Retry', async () => {
    await refusedAtTheEnd();
    retry(row().id);
    await pass();
    expect(row()).toMatchObject({ status: 'complete', progress: 100, session_id: 'upl_2', bytesUploaded: SIZE });
    expect([partsOf('upl_1'), partsOf('upl_2')]).toEqual([3, 3]);
    expect(server.stored).toEqual(['parts']);
    expect(inits()).toBe(2);
  });

  it('starts over once per try: when the new one is refused as well, the person hears why', async () => {
    await refusedAtTheEnd();
    server.completes.push(GONE);
    retry(row().id);
    await pass(600_000);
    expect(row()).toMatchObject({ status: 'error', session_id: 'upl_2' });
    expect(inits()).toBe(2);

    // Still no room, which init says before a byte is sent. The row keeps no
    // dead session, so the next press asks init at once.
    server.completes = [GONE];
    server.inits = [FULL];
    retry(row().id);
    await pass(600_000);
    expect(row()).toMatchObject({ status: 'error', error: 'Storage is full', session_id: null, total_parts: null, uploaded_parts: [], bytesUploaded: 0, progress: 0 });
    server.log = [];
    retry(row().id);
    await pass();
    expect(server.log[0]).toBe('POST /api/upload/init');
    expect(row().status).toBe('complete');
  });

  it('is also a new upload when the server no longer knows the session', async () => {
    await refusedAtTheEnd();
    server.completes = [];
    server.forgotten = ['upl_1'];
    retry(row().id);
    await pass();
    expect(row()).toMatchObject({ status: 'complete', session_id: 'upl_2' });
    expect(partsOf('upl_2')).toBe(3);
  });

  it('keeps its parts when the server was only busy at the end', async () => {
    await refusedAtTheEnd();
    server.completes = [refusal(503, 'Storage is busy', {}, { 'Retry-After': '1' })];
    retry(row().id);
    await pass();
    expect(row()).toMatchObject({ status: 'error', session_id: 'upl_1' });
    retry(row().id);
    await pass();
    expect(row().status).toBe('complete');
    expect(inits()).toBe(1);
    expect(partsOf('upl_1')).toBe(3);
  });

  it('opens no new one for a row that is canceled while the server is asked', async () => {
    await refusedAtTheEnd();
    server.completes = [];
    server.forgotten = ['upl_1'];
    retry(row().id);
    cancel(row().id);
    await pass(60_000);
    expect(row().status).toBe('canceled');
    expect(inits()).toBe(1);
  });
});
