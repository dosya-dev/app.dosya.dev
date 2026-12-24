import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fromDoor, refusal, REUSED, ROLE_FULL, SLOTS_FULL, STILL_RUNNING, TOO_LARGE, tooMany, UploadApi, type Fate } from './api-fixture';
import { uploadBlob, UploadError, UploadLine, type Tries, type UploadTarget } from './upload';

const target = { workspaceId: 'w1', folderId: 'fld_1', name: 'IMG_1.jpg', mtimeMs: 0 };
const MB = 1024 * 1024;

/** The upload doors, answering that they stored `size(sent)` bytes; undefined leaves the size out. */
function server(size: (sent: number) => number | undefined, resumable?: { part_size: number; total_parts: number }) {
  let sent = 0;
  const calls: string[] = [];
  const answer = (body: object) => new Response(JSON.stringify({ ok: true, ...body }), { status: 200 });
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), 'https://api.example').pathname;
    calls.push(`${init?.method} ${path}`);
    if (path.endsWith('/init')) return answer({ session_id: 's1', upload_url: '/api/upload/s1', resumable: resumable ?? null });
    if (init?.body) sent += (init.body as Blob).size;
    if (path.includes('/part/')) return answer({});
    return answer({ file: { id: 'file_1', size_bytes: size(sent) } });
  }));
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('uploadBlob', () => {
  const photo = new Blob([new Uint8Array(1_234)]);
  const video = new Blob([new Uint8Array(25 * MB)]);
  const parts = { part_size: 10 * MB, total_parts: 3 };

  it('answers the new file once the server has stored every byte', async () => {
    server((sent) => sent);
    expect(await uploadBlob(photo, target)).toBe('file_1');
    const calls = server((sent) => sent, parts);
    expect(await uploadBlob(video, target)).toBe('file_1');
    expect(calls.at(-1)).toBe('POST /api/upload/s1/complete');
  });

  it('fails when the server stored fewer bytes than were sent', async () => {
    server((sent) => sent - 1);
    await expect(uploadBlob(photo, target)).rejects.toBeInstanceOf(UploadError);
    server((sent) => sent - 1, parts);
    // No status: the import may try again, unlike a refusal.
    await expect(uploadBlob(video, target)).rejects.toMatchObject({ name: 'UploadError', status: 0 });
  });

  it('does not ask for a size the server leaves out', async () => {
    server(() => undefined);
    expect(await uploadBlob(photo, target)).toBe('file_1');
  });

  it('words a lost connection itself, and an answer that is not JSON', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(uploadBlob(photo, target)).rejects.toMatchObject({ message: 'Network error. Please try again.', status: 0 });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Bad gateway</html>', { status: 502 })));
    await expect(uploadBlob(photo, target)).rejects.toMatchObject({ message: 'Request failed (502). Please try again.', status: 502 });
  });

  it('keeps the words of a refusal, and words one that is only a code', async () => {
    const refuse = (status: number, error: string) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: false, error }), { status })));
    refuse(413, 'Storage limit reached');
    await expect(uploadBlob(photo, target)).rejects.toMatchObject({ message: 'Storage limit reached', status: 413 });
    refuse(403, 'folder_locked');
    await expect(uploadBlob(photo, target)).rejects.toMatchObject({ message: 'This folder is locked. Enter its password to open it.', status: 403 });
  });
});

describe('the files of an import', () => {
  const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const IN_ONE = ['PUT /api/upload/file'];
  const inTwo = (n: number) => ['POST /api/upload/init', `PUT /api/upload/upl_${n}`];

  let api: UploadApi;
  /** What the files of this import share. */
  let line: UploadLine;
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    api = new UploadApi();
    line = new UploadLine();
    vi.stubGlobal('fetch', api.fetch);
  });
  afterEach(() => { vi.useRealTimers(); });

  const upload = (size: number, over: Partial<UploadTarget> = {}) => uploadBlob(new Blob([new Uint8Array(size)]), { ...target, ...over }, line);
  /** Let everything that needs no clock happen, then move the clock. */
  const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
  /** How an upload ended, once it has. */
  const watch = (running: Promise<string>) => {
    const end: { id?: string; error?: UploadError } = {};
    running.then((id) => { end.id = id; }, (error) => { end.error = error; });
    return end;
  };
  const times = () => api.sent.map((r) => (r.at - 1_800_000_000_000) / 1000);

  describe('a small one goes in one request', () => {
    it('with its name and place in the address, and its type, date and key beside it', async () => {
      expect(await upload(1_234, { mtimeMs: 1_563_096_600_000 })).toBe('file_1');
      expect(api.log).toEqual(IN_ONE);
      const [put] = api.sent;
      expect(Object.fromEntries(put.url.searchParams)).toEqual({ workspace_id: 'w1', file_name: 'IMG_1.jpg', folder_id: 'fld_1' });
      expect(Object.fromEntries(put.headers)).toEqual({
        'content-type': 'image/jpeg', 'x-dosya-source-mtime': '1563096600', 'x-dosya-idempotency-key': expect.stringMatching(UUID_V4),
      });
      expect((put.body as Blob).size).toBe(1_234);
      expect(put.credentials).toBe('include');
    });

    it.each([
      [0, IN_ONE],
      [8 * MB, IN_ONE],
      [8 * MB + 1, inTwo(1)],
    ])('%i bytes: %j', async (size, log) => {
      expect(await upload(size)).toBe('file_1');
      expect(api.log).toEqual(log);
      expect(api.stored).toEqual([{ id: 'file_1', name: 'IMG_1.jpg', folder: 'fld_1', size }]);
    });

    it.each(['a&b=c.txt', 'a+b c.txt', '100%25 #1?.txt', 'e\u0301 combining.txt', '😀 日本語.txt', '..;x=1.txt'])('the name %j arrives as it is', async (name) => {
      await upload(1, { name });
      expect(api.log).toEqual(IN_ONE);
      expect(api.stored[0].name).toBe(name);
    });

    it('leaves out what is empty: no folder at the top, no date for a file without one', async () => {
      await upload(1, { folderId: null });
      expect([...api.sent[0].url.searchParams.keys()].sort()).toEqual(['file_name', 'workspace_id']);
      expect(api.sent[0].headers.has('X-Dosya-Source-Mtime')).toBe(false);
    });

    it('goes the two-step way where the browser cannot make a key', async () => {
      vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
      expect(await upload(1)).toBe('file_1');
      expect(api.log).toEqual(inTwo(1));
    });

    it('makes no share link, whatever the answer offers, and neither does a large one', async () => {
      await upload(1);
      await upload(8 * MB + 1);
      expect(api.log).toEqual([...IN_ONE, ...inTwo(1)]);
    });
  });

  it.each([
    ['one request', 1_000, 1, null],
    ['one request, with nothing left of the file', 1_000, 1_000, null],
    ['init and a PUT', 8 * MB + 1, 1, null],
    ['parts', 10 * MB, 1, { part_size: 5 * MB }],
  ])('a copy with other bytes than were sent is no import: %s', async (_way, size, lost, parts) => {
    api.parts = parts;
    api.loses.push(lost);
    // No status: the import may try again, unlike after a refusal.
    await expect(upload(size)).rejects.toMatchObject({ name: 'UploadError', status: 0 });
    expect(await upload(size)).toBe('file_2');
  });

  describe('a try whose end nobody knows', () => {
    it('is made once more at once, and finds the file stored: one file, not two', async () => {
      api.next.file.push('lost');
      expect(await upload(1_000)).toBe('file_1');
      expect(api.log).toEqual([...IN_ONE, ...IN_ONE]);
      expect(new Set(api.keys()).size).toBe(1);
      expect(times()).toEqual([0, 0]);
      expect(api.stored).toHaveLength(1);
    });

    it('fails when the line is down, and a later try finds the file stored', async () => {
      const tries: Tries = {};
      api.next.file.push('lost', 'blocked');
      api.next.init.push('blocked');
      await expect(upload(1_000, { tries })).rejects.toMatchObject({ message: 'Network error. Please try again.', status: 0 });
      expect(await upload(1_000, { tries })).toBe('file_1');
      expect(new Set(api.keys()).size).toBe(1);
      expect(api.stored).toHaveLength(1);
    });

    it.each([500, 503])('keeps its key after a %i, and does not go the slow way', async (status) => {
      const tries: Tries = {};
      api.next.file.push(fromDoor(refusal(status, 'Could not start the upload', {}, { 'Retry-After': '30' })));
      await expect(upload(1_000, { tries })).rejects.toMatchObject({ status });
      expect(await upload(1_000, { tries })).toBe('file_1');
      expect(api.log).toEqual([...IN_ONE, ...IN_ONE]);
      expect(new Set(api.keys()).size).toBe(1);
    });

    it('is not over with an answer that breaks off: the next one finds the file stored', async () => {
      const tries: Tries = {};
      api.next.file.push('cut');
      await expect(upload(1_000, { tries })).rejects.toMatchObject({ name: 'UploadError' });
      expect(await upload(1_000, { tries })).toBe('file_1');
      expect(api.stored).toHaveLength(1);
    });

    it('goes the old way once init answers what the door did not, and the door stays open for the others', async () => {
      await upload(1);
      // What a browser makes of a server that refuses this one address before the API sees it.
      api.next.file.push('blocked', 'blocked');
      expect(await upload(1, { name: 'odd.php' })).toBe('file_2');
      expect(await upload(1)).toBe('file_3');
      expect(api.log).toEqual([...IN_ONE, ...IN_ONE, ...IN_ONE, ...inTwo(1), ...IN_ONE]);
    });
  });

  describe('answers about the key', () => {
    it('waits as told while the first try is still running, twice, then uploads under a new key', async () => {
      api.next.file.push(STILL_RUNNING, STILL_RUNNING, STILL_RUNNING);
      const end = watch(upload(1_000));
      await pass(20_000);
      expect(end).toEqual({ id: 'file_1' });
      expect(times()).toEqual([0, 5, 10, 10]);
      const [a, b, c, d] = api.keys();
      expect([b, c]).toEqual([a, a]);
      expect(d).toMatch(UUID_V4);
      expect(d).not.toBe(a);
    });

    it("takes the first try's answer when it finishes during the wait", async () => {
      api.next.file.push('lost', STILL_RUNNING);
      const end = watch(upload(1_000));
      await pass(5_000);
      expect(end).toEqual({ id: 'file_1' });
      expect(new Set(api.keys()).size).toBe(1);
      expect(api.stored).toHaveLength(1);
    });

    it('does not go the old way over two breaks of the line with an answer in between', async () => {
      api.next.file.push('lost', STILL_RUNNING, 'blocked');
      const end = watch(upload(1_000));
      await pass(5_000);
      expect(end).toEqual({ id: 'file_1' });
      expect(api.log).toEqual(Array(4).fill(IN_ONE[0]));
      expect(api.stored).toHaveLength(1);
    });

    it('makes a new key at once when the old one named another file, and gives up when that does not help', async () => {
      const tries: Tries = {};
      api.next.file.push(REUSED);
      expect(await upload(1, { tries })).toBe('file_1');
      expect(new Set(api.keys()).size).toBe(2);
      // The new one is the file's from now on.
      expect(tries.key).toBe(api.keys()[1]);

      api.always.file = REUSED;
      await expect(upload(1)).rejects.toMatchObject({ status: 409 });
      expect(api.keys()).toHaveLength(4);
    });

    it('takes a new key when the server counted other bytes than were sent, or the next try would only hear of that copy', async () => {
      const tries: Tries = {};
      api.loses.push(1);
      await expect(upload(1_000, { tries })).rejects.toMatchObject({ name: 'UploadError', status: 0 });
      expect(await upload(1_000, { tries })).toBe('file_2');
      expect(new Set(api.keys()).size).toBe(2);
    });
  });

  describe('a server that has no such door', () => {
    const OLD: [string, Fate, number][] = [
      // What the API says to an address it does not know: a refusal like any other, only without the door's mark.
      ['404', refusal(404, 'Not found'), 1],
      ['405', { status: 405 }, 1],
      ['a key the browser may not send there', 'blocked', 2],
    ];

    it.each(OLD)('%s: one file asks, and all go the old way', async (_what, fate, asked) => {
      api.always.file = fate;
      for (let i = 1; i <= 5; i++) expect(await upload(i)).toBe(`file_${i}`);
      expect(api.at('file')).toHaveLength(asked);
      expect(api.log.slice(asked)).toEqual([1, 2, 3, 4, 5].flatMap(inTwo));
    });

    it.each<[string, Fate, number]>([
      ['404', refusal(404, 'Not found'), 1],
      // Silence can also be about one odd name, so it takes five files in a row.
      ['a key the browser may not send there', 'blocked', 10],
    ])('may be an older one put back in the middle of an import: %s', async (_what, fate, asked) => {
      await upload(1);
      api.always.file = fate;
      for (let i = 2; i <= 20; i++) expect(await upload(i)).toBe(`file_${i}`);
      expect(api.at('file').slice(1)).toHaveLength(asked);
      expect(api.log.slice(-2)).toEqual(inTwo(19));
    });

    it('is not seen in files that get no answer while others do', async () => {
      await upload(1);
      for (let i = 0; i < 4; i++) {
        api.next.file.push(...Array(8).fill('blocked'));
        for (let n = 0; n < 5; n++) await upload(1);
      }
      expect(api.log.slice(-1)).toEqual(IN_ONE);
    });

    it('is not seen in files that get no answer from init either', async () => {
      await upload(1);
      api.always.file = 'blocked';
      api.always.init = 'blocked';
      for (let i = 0; i < 20; i++) await expect(upload(1)).rejects.toMatchObject({ status: 0 });
      delete api.always.file;
      delete api.always.init;
      await upload(1);
      expect(api.log.slice(-1)).toEqual(IN_ONE);
    });

    it('is asked by one file only, however many start with it', async () => {
      api.latency = () => 100;
      const first = [1, 2, 3].map((size) => watch(upload(size)));
      await pass(1_000);
      expect(first.map((end) => end.id).sort()).toEqual(['file_1', 'file_2', 'file_3']);
      expect(api.at('file')).toHaveLength(1);
      expect(api.at('init')).toHaveLength(2);
      // The first has found the door: nobody takes the long way any more.
      api.latency = () => 0;
      await upload(4);
      await upload(5);
      expect(api.log.slice(-2)).toEqual([...IN_ONE, ...IN_ONE]);
    });

    it.each([
      ['signed out', refusal(401, 'Not authenticated')],
      ['a server error', refusal(502, 'Bad gateway')],
    ])('is not told from an answer that did not come from the door: %s', async (_why, answer) => {
      api.next.file.push(answer);
      await expect(upload(1)).rejects.toMatchObject({ status: answer.status });
      expect(await upload(1)).toBe('file_1');
      expect(api.log).toEqual([...IN_ONE, ...IN_ONE]);
    });

    it('is not told from a line that is down', async () => {
      api.next.file.push('blocked', 'blocked');
      api.next.init.push('blocked');
      await expect(upload(1)).rejects.toMatchObject({ status: 0 });
      expect(await upload(1)).toBe('file_1');
      expect(api.log.slice(3)).toEqual(IN_ONE);
    });
  });

  describe('a refusal of the door', () => {
    it.each([
      ['no permission', refusal(403, "You don't have upload permission in this workspace")],
      ['no space', refusal(400, 'Storage limit reached', { code: 'quota_exceeded' })],
      ['a file larger than the role may send', refusal(413, 'This role does not permit files larger than 500 bytes (max_file_size_bytes)')],
      ['a folder that is gone', refusal(404, 'Destination folder not found')],
      ['a limit that ends tomorrow', refusal(429, 'This role has exceeded its daily egress limit', {}, { 'Retry-After': '40000' })],
      ['too many requests, without a word on when to come back', refusal(429, 'Too many requests')],
    ])('%s: is final, and is not tried the slow way', async (_why, answer) => {
      api.next.file.push(fromDoor(answer));
      const end = watch(upload(1_000));
      await pass(60_000);
      expect(end.error).toMatchObject({ name: 'UploadError', status: answer.status, message: (answer.body as { error: string }).error });
      expect(api.log).toEqual(IN_ONE);
      // It was the door that spoke: the next file does not ask again whether there is one.
      expect(line.door).toBe('open');
    });

    it('too large for it: that file goes the old way, the next one does not', async () => {
      const tries: Tries = {};
      api.next.file.push(TOO_LARGE);
      api.next.put.push(refusal(500, 'Upload failed'));
      await expect(upload(1_000, { tries })).rejects.toMatchObject({ status: 500 });
      expect(await upload(1_000, { tries })).toBe('file_1');
      expect(await upload(1)).toBe('file_2');
      expect(api.log).toEqual([...IN_ONE, ...inTwo(1), ...inTwo(2), ...IN_ONE]);
    });

    it.each([
      ['the workspace', SLOTS_FULL],
      ['the role', ROLE_FULL],
    ])('no free slot in %s: from then on that file asks init, which says no before a byte is sent', async (_where, full) => {
      const tries: Tries = {};
      api.next.file.push(fromDoor(full));
      api.next.init.push(full, full);
      for (let i = 0; i < 3; i++) {
        const end = watch(upload(1_000, { tries }));
        await pass();
        // At once: how long to wait for a slot is up to the run.
        expect(end.error).toMatchObject({ status: full.status, message: (full.body as { error: string }).error });
      }
      expect(await upload(1_000, { tries })).toBe('file_1');
      expect(api.log).toEqual([...IN_ONE, 'POST /api/upload/init', 'POST /api/upload/init', ...inTwo(1)]);
      expect(await upload(1)).toBe('file_2');
      expect(api.log.slice(-1)).toEqual(IN_ONE);
    });

    it('no free slot at init, for a file that may be stored already: the next try asks the door, which knows its key', async () => {
      const tries: Tries = {};
      api.next.file.push('lost', 'blocked');
      api.next.init.push(SLOTS_FULL);
      await expect(upload(1_000, { tries })).rejects.toThrow('uploads in progress');
      expect(await upload(1_000, { tries })).toBe('file_1');
      expect(api.log).toEqual([...IN_ONE, ...IN_ONE, 'POST /api/upload/init', ...IN_ONE]);
      expect(api.stored).toHaveLength(1);
    });
  });

  describe('too many requests in a minute', () => {
    it.each([[42, 5], [3, 3]])('are told to come back in %i s: the same request goes again after %i s', async (told, waited) => {
      api.next.file.push(tooMany(told));
      const end = watch(upload(1_000));
      await pass(60_000);
      expect(end).toEqual({ id: 'file_1' });
      expect(times()).toEqual([0, waited]);
      expect(new Set(api.keys()).size).toBe(1);
    });

    it('are not what a role says when its slots are taken: nobody else waits for that', async () => {
      await upload(1);
      api.next.file.push(fromDoor(ROLE_FULL));
      api.next.init.push(ROLE_FULL);
      const ends = [1, 8 * MB + 1, 2, 8 * MB + 2].map((size) => watch(upload(size)));
      await pass();
      expect(ends.map((end) => end.error?.status ?? end.id)).toEqual([429, 429, 'file_2', 'file_3']);
    });

    it('hold back every file, not only the one that heard it', async () => {
      await upload(1);
      api.next.file.push(tooMany(42));
      const ends = [watch(upload(1))];
      await pass(1_000);
      ends.push(watch(upload(1)), watch(upload(8 * MB + 1)));
      await pass(3_900);
      expect(api.sent).toHaveLength(2);
      await pass(100);
      expect(ends.every((end) => end.id)).toBe(true);
      expect(times().slice(2)).toEqual([5, 5, 5, 5]);
    });

    it('do not hold back the parts of a file that is under way, only its end', async () => {
      api.parts = { part_size: 5 * MB, parallel_parts: true };
      api.latency = (r) => (r.door === 'file' ? 10 : 100);
      const large = watch(upload(25 * MB));
      await pass(150);
      api.next.file.push(tooMany(42));
      const small = watch(upload(1));
      await pass(1_000);
      expect(api.at('part')).toHaveLength(5);
      expect(api.at('complete')).toHaveLength(0);
      await pass(5_000);
      expect([large.id, small.id].sort()).toEqual(['file_1', 'file_2']);
    });

    it('do not hold back the bytes of a file that goes in one piece either', async () => {
      api.latency = (r) => (r.door === 'init' ? 100 : 10);
      api.next.file.push(tooMany(42));
      const large = watch(upload(8 * MB + 1));
      const small = watch(upload(1));
      await pass(1_000);
      expect([large.id, small.id]).toEqual(['file_1', undefined]);
      await pass(5_000);
      expect(small.id).toBe('file_2');
    });

    it('come to an end after two minutes for one file', async () => {
      api.always.file = tooMany(42);
      const end = watch(upload(1));
      await pass(119_900);
      expect(end).toEqual({});
      await pass(100);
      expect(end.error).toMatchObject({ status: 429, message: 'Too many requests' });
      expect(api.log).toEqual(Array(25).fill(IN_ONE[0]));
    });

    it('at the start or the end of a large file send none of its parts again', async () => {
      api.parts = { part_size: 5 * MB };
      api.next.init.push(tooMany(42));
      api.next.complete.push(tooMany(42), tooMany(2));
      const end = watch(upload(10 * MB));
      await pass(60_000);
      expect(end).toEqual({ id: 'file_1' });
      expect(api.at('init')).toHaveLength(2);
      expect(api.at('part')).toHaveLength(2);
      expect(api.at('complete').map((r) => (r.at - 1_800_000_000_000) / 1000)).toEqual([5, 10, 12]);
    });

    it('may hold up each step of a large file for two minutes, not all of them together', async () => {
      const tries: Tries = {};
      const twoMinutes = Array(24).fill(tooMany(42));
      api.next.init.push(...twoMinutes, ROLE_FULL, ...twoMinutes);
      api.next.put.push(...twoMinutes);
      const first = watch(upload(8 * MB + 1, { tries }));
      await pass(120_000);
      expect(first.error).toMatchObject({ message: 'This role has exceeded its concurrent-transfers limit' });
      const second = watch(upload(8 * MB + 1, { tries }));
      await pass(240_000);
      expect(second).toEqual({ id: 'file_1' });
    });

    it('can refuse the bytes of a file that init has let in, where a role sets the limit: they go again, without another init', async () => {
      api.next.put.push(tooMany(42));
      const end = watch(upload(8 * MB + 1));
      await pass(5_000);
      expect(end).toEqual({ id: 'file_1' });
      expect(api.log).toEqual([...inTwo(1), inTwo(1)[1]]);
    });
  });

  describe('the end of a large file', () => {
    const SIZE = 25 * MB;
    const askedAt = () => api.at('complete').map((r) => (r.at - 1_800_000_000_000) / 1000);
    beforeEach(() => { api.parts = { part_size: 5 * MB, parallel_parts: true }; });

    it.each<[string, Fate[]]>([
      ['its answer got lost', ['lost']],
      ['two answers in a row got lost', ['lost', 'lost']],
      ['its answer broke off', ['cut']],
      ['it never left the browser', ['blocked']],
      ['the server could not store it just now', [refusal(503, 'Please try again')]],
    ])('is asked for again when %s: one file, and no part goes twice', async (_, fates) => {
      api.next.complete.push(...fates);
      const end = watch(upload(SIZE));
      await pass(60_000);
      expect(end).toEqual({ id: 'file_1' });
      expect(api.stored).toHaveLength(1);
      expect(api.at('init')).toHaveLength(1);
      expect(api.at('part')).toHaveLength(5);
      expect(askedAt()).toEqual([0, 2, 8].slice(0, fates.length + 1));
    });

    it('is asked for three times at most, then the file fails with the first error', async () => {
      api.next.complete.push('blocked');
      api.always.complete = refusal(500, 'Could not store it');
      const end = watch(upload(SIZE));
      await pass(60_000);
      expect(end.error).toMatchObject({ status: 0 });
      expect(askedAt()).toEqual([0, 2, 8]);
    });

    it('is not asked for again once the server says that the upload is over: the first error lets the import send the file again', async () => {
      api.next.complete.push(refusal(502, 'Could not put the parts together'), refusal(409, 'Upload session is already failed'));
      const end = watch(upload(SIZE));
      await pass(60_000);
      expect(end.error).toMatchObject({ status: 502 });
      expect(askedAt()).toEqual([0, 2]);
    });

    it('is not asked for again after a refusal', async () => {
      api.always.complete = refusal(413, 'Storage limit reached');
      const end = watch(upload(SIZE));
      await pass(60_000);
      expect(end.error).toMatchObject({ status: 413 });
      expect(askedAt()).toEqual([0]);
    });
  });

  describe('the parts of a large file', () => {
    const SIZE = 25 * MB;
    const partsAt = () => api.at('part').map((r) => [Number(r.url.pathname.split('/').pop()), (r.at - 1_800_000_000_000) / 100]);
    beforeEach(() => { api.latency = () => 100; });

    it('all go at once when the server has prepared the upload, three at a time', async () => {
      api.parts = { part_size: 5 * MB, parallel_parts: true };
      const end = watch(upload(SIZE));
      await pass(10_000);
      expect(end).toEqual({ id: 'file_1' });
      expect(partsAt()).toEqual([[1, 1], [2, 1], [3, 1], [4, 2], [5, 2]]);
      expect(api.log.at(-1)).toBe('POST /api/upload/upl_1/complete');
      expect(api.stored[0].size).toBe(SIZE);
    });

    it.each([{}, { parallel_parts: false }])('the first goes alone when the server says %j', async (more) => {
      api.parts = { part_size: 5 * MB, ...more };
      const end = watch(upload(SIZE));
      await pass(10_000);
      expect(end).toEqual({ id: 'file_1' });
      expect(partsAt()).toEqual([[1, 1], [2, 2], [3, 2], [4, 2], [5, 3]]);
    });

    // Only a limit that counts every request refuses a part, so nothing gets through before the rest is over.
    it.each([2, 42])('one that is refused for too many requests, with %i s to wait, goes again after 5 s, and no other starts before that', async (told) => {
      api.parts = { part_size: 5 * MB, parallel_parts: true };
      api.latency = (r) => (r.url.pathname.endsWith('/part/2') ? 50 : 100);
      api.next.part.push(null, tooMany(told));
      const end = watch(upload(SIZE));
      await pass(1_000);
      const other = watch(upload(1));
      await pass(10_000);
      expect([end.id, other.id].sort()).toEqual(['file_1', 'file_2']);
      expect(partsAt()).toEqual([[1, 1], [2, 1], [3, 1], [2, 51.5], [4, 51.5], [5, 51.5]]);
      expect(api.at('file').map((r) => (r.at - 1_800_000_000_000) / 100)).toEqual([51.5]);
      expect(api.at('init')).toHaveLength(1);
    });

    it('one that is refused for two minutes ends the upload', async () => {
      api.parts = { part_size: 5 * MB, parallel_parts: true };
      api.latency = () => 0;
      api.always.part = tooMany(42);
      const end = watch(upload(SIZE));
      await pass(119_900);
      expect(end).toEqual({});
      await pass(100);
      expect(end.error).toMatchObject({ status: 429, message: 'Too many requests' });
      expect(api.at('part')).toHaveLength(3 * 25);
    });

    it('one that fails lets the running ones end, starts no other and does not complete', async () => {
      api.parts = { part_size: 5 * MB, parallel_parts: true };
      api.next.part.push(null, refusal(500, 'Part 2 was not stored'), null);
      api.latency = (r) => (/\/part\/[13]$/.test(r.url.pathname) ? 900 : 100);
      const end = watch(upload(SIZE));
      await pass(500);
      expect(end).toEqual({});
      await pass(10_000);
      expect(end.error).toMatchObject({ status: 500, message: 'Part 2 was not stored' });
      expect(api.at('part')).toHaveLength(3);
      expect(api.at('complete')).toEqual([]);
    });
  });
});
