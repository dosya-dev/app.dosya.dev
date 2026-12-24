// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fromDoor, refusal, ROLE_FULL, SLOTS_FULL, tooMany, UploadApi, type Door, type Sent } from './api-fixture';
import { buildPlan, type Archive } from './plan';
import { resumeKey, STOP_AFTER, TakeoutRun, type Deps, type MetaItem } from './runner';
import { uploadBlob, UploadError, UploadLine } from './upload';
import { entryBlob, fileReader, readZipDirectory, ZipError, type ZipEntry } from './zip';
import { makeZip, type FixtureEntry } from './zip-fixture';

const MB = 1024 * 1024;
let crc = 1;
const entry = (name: string, size = 10): ZipEntry => ({
  name, isDir: false, size, storedSize: size, method: 0, localHeaderOffset: 0, crc32: crc++, encrypted: false, mtime: null,
});
const sidecar = JSON.stringify({ photoTakenTime: { timestamp: '1563096600' }, geoData: { latitude: 41.9, longitude: 12.5 } });

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
}

function setup(over: Partial<Deps> = {}, extra: ZipEntry[] = []) {
  const archives: Archive[] = [{
    file: { name: 'takeout-1-001.zip', size: 99 } as File,
    entries: [
      entry('Takeout/Google Photos/Trip/a.jpg'),
      entry('Takeout/Google Photos/Trip/a.jpg.supplemental-metadata.json'),
      entry('Takeout/Google Photos/Trip/b.jpg'),
      entry('Takeout/Drive/notes.txt'),
      ...extra,
    ],
  }];
  const plan = buildPlan(archives);
  const uploads: { folderId: string | null; name: string; mtimeMs: number }[] = [];
  const meta: MetaItem[][] = [];
  const folders: string[] = [];
  const storage = memoryStorage();
  const deps: Deps = {
    readEntry: async (_f, e) => new Blob([e.name.endsWith('.json') ? sidecar : 'bytes']),
    ensureFolder: async (path) => { folders.push(path); return `fld:${path}`; },
    upload: async (_b, t) => { uploads.push(t); return `file:${t.name}`; },
    postMeta: async (items) => { meta.push(items); },
    sleep: async () => {},
    storage,
    ...over,
  };
  return { archives, plan, deps, uploads, meta, folders, storage };
}

describe('TakeoutRun', () => {
  it('uploads every item into its folder and sends Google\'s date and place for the photo that has one', async () => {
    const s = setup();
    const run = new TakeoutRun(s.archives, s.plan, { workspaceId: 'w1', destFolderId: null, applyDates: true }, s.deps);
    expect(await run.run()).toBe('done');
    expect(s.uploads.map((u) => `${u.folderId}/${u.name}`).sort()).toEqual([
      'fld:Google Takeout/Drive/notes.txt', 'fld:Google Takeout/Google Photos/Trip/a.jpg', 'fld:Google Takeout/Google Photos/Trip/b.jpg',
    ]);
    // One create per folder, however many files land in it.
    expect(new Set(s.folders).size).toBe(s.folders.length);
    expect(s.meta.flat()).toEqual([{ file_id: 'file:a.jpg', captured_at: expect.stringMatching(/^2019-07-1\dT/), latitude: 41.9, longitude: 12.5 }]);
    expect(run.progress).toMatchObject({ total: 3, done: 3, datesApplied: 1, placesApplied: 1, failures: [] });
    // The next import knows what this one brought in.
    expect(new TakeoutRun(s.archives, s.plan, { workspaceId: 'w1', destFolderId: null, applyDates: true }, s.deps).progress).toMatchObject({ resumed: 3, done: 3 });
  });

  it('sends no dates when the option is off', async () => {
    const s = setup();
    await new TakeoutRun(s.archives, s.plan, { workspaceId: 'w1', destFolderId: null, applyDates: false }, s.deps).run();
    expect(s.meta).toEqual([]);
  });

  it('resumes: files a previous session finished are not uploaded again', async () => {
    const s = setup();
    const opts = { workspaceId: 'w1', destFolderId: 'dest', applyDates: true };
    const full: Deps['upload'] = async (_b, t) => { if (t.name !== 'a.jpg') throw new UploadError('Storage limit reached', 413); return 'file:a.jpg'; };
    expect(await new TakeoutRun(s.archives, s.plan, opts, { ...s.deps, upload: full }).run()).toBe('stopped');
    const run = new TakeoutRun(s.archives, s.plan, opts, s.deps);
    expect(run.progress).toMatchObject({ done: 1, resumed: 1 });
    await run.run();
    expect(s.uploads.map((u) => u.name).sort()).toEqual(['b.jpg', 'notes.txt']);
  });

  it.each([
    // A reloaded tab leaves its uploads counted: for 10 minutes in the workspace, for 15 in a role with a limit of its own.
    ['the workspace', 'Too many uploads in progress', 429, 10],
    ['the role', (ROLE_FULL.body as { error: string }).error, 429, 15],
  ])('waits out the upload ceiling of %s instead of failing the file', async (_whose, reason, status, minutes) => {
    let waited = 0;
    const s = setup({ sleep: async (ms) => { waited += ms; } });
    const upload = s.deps.upload;
    s.deps.upload = async (b, t) => {
      // One file at the ceiling, or three would share the minutes.
      if (t.name === 'a.jpg' && waited < minutes * 60_000) throw new UploadError(reason, status);
      return upload(b, t);
    };
    const run = new TakeoutRun(s.archives, s.plan, { workspaceId: 'w1', destFolderId: null, applyDates: true }, s.deps);
    expect(await run.run()).toBe('done');
    expect(run.progress.failures).toEqual([]);
    expect(waited).toBe(minutes * 60_000);
  });

  it('gives up on a file that finds no free slot for 16 minutes, and carries on', async () => {
    let waited = 0;
    const s = setup({ sleep: async (ms) => { waited += ms; } });
    const upload = s.deps.upload;
    s.deps.upload = async (b, t) => {
      if (t.name === 'a.jpg') throw new UploadError('Too many uploads in progress', 429);
      return upload(b, t);
    };
    const run = new TakeoutRun(s.archives, s.plan, { workspaceId: 'w1', destFolderId: null, applyDates: true }, s.deps);
    expect(await run.run()).toBe('done');
    expect(run.progress.failures.map((f) => f.name)).toEqual(['a.jpg']);
    expect(Math.floor(waited / 60_000)).toBe(16);
  });

  it('records a file that keeps failing and carries on with the rest', async () => {
    const s = setup();
    const upload = s.deps.upload;
    s.deps.upload = async (b, t) => { if (t.name === 'b.jpg') throw new UploadError('Server error', 500); return upload(b, t); };
    const run = new TakeoutRun(s.archives, s.plan, { workspaceId: 'w1', destFolderId: null, applyDates: true }, s.deps);
    expect(await run.run()).toBe('done');
    expect(run.progress.failures).toEqual([{ name: 'b.jpg', dir: 'Google Takeout/Google Photos/Trip', kind: 'photo', reason: 'Server error' }]);
    expect(s.uploads).toHaveLength(2);
  });

  it('stops at once when the workspace is out of storage', async () => {
    const s = setup({ upload: async () => { throw new UploadError('Storage limit reached', 413); } });
    const run = new TakeoutRun(s.archives, s.plan, { workspaceId: 'w1', destFolderId: null, applyDates: true }, s.deps);
    expect(await run.run()).toBe('stopped');
    expect(run.stoppedBecause).toEqual({ reason: 'Storage limit reached' });
  });

  it('pauses after the files in flight, and keeps what finished for the resume', async () => {
    const s = setup({}, ['1', '2', '3', '4', '5'].map((n) => entry(`Takeout/Drive/more-${n}.txt`)));
    const opts = { workspaceId: 'w1', destFolderId: null, applyDates: true };
    let run!: TakeoutRun;
    const upload = s.deps.upload;
    s.deps.upload = async (b, t) => { run.pause(); return upload(b, t); };
    run = new TakeoutRun(s.archives, s.plan, opts, s.deps);
    expect(await run.run()).toBe('paused');
    expect(s.uploads.length).toBeGreaterThan(0);
    expect(s.uploads.length).toBeLessThan(s.plan.items.length);
    // What the next visit to the page finds on record.
    expect(new TakeoutRun(s.archives, s.plan, opts, s.deps).progress.resumed).toBe(s.uploads.length);
  });
});

/** Real zips read by the real reader; only the server is a stand-in. */
describe('an export with damaged files in it', () => {
  const PART = 'takeout-20261101T122519Z-3-001.zip';

  async function open(parts: Record<string, FixtureEntry[]>): Promise<Archive[]> {
    return Promise.all(Object.entries(parts).map(async ([name, entries]) => {
      const file = new File([makeZip(entries) as BlobPart], name);
      return { file, entries: await readZipDirectory(fileReader(file), file.size) };
    }));
  }

  /** One import of `archives`. `storage` is the browser's, so a second one can follow the first. */
  async function run(archives: Archive[], storage = memoryStorage(), over: Partial<Deps> = {}, dedupeAlbums = true) {
    const uploads = new Map<string, string>();
    const meta: MetaItem[] = [];
    const deps: Deps = {
      readEntry: entryBlob,
      ensureFolder: async (path) => path,
      upload: async (blob, t) => {
        uploads.set(`${t.folderId}/${t.name}`, new TextDecoder().decode(await blob.arrayBuffer()));
        return `file:${t.name}`;
      },
      postMeta: async (items) => { meta.push(...items); },
      sleep: async () => {},
      storage,
      ...over,
    };
    const it = new TakeoutRun(archives, buildPlan(archives, { dedupeAlbums }), { workspaceId: 'w1', destFolderId: null, applyDates: true }, deps);
    const outcome = await it.run();
    return { outcome, progress: it.progress, stoppedBecause: it.stoppedBecause, uploads, meta };
  }

  const drive = (name: string, extra: Partial<FixtureEntry> = {}): FixtureEntry => ({ name: `Takeout/Drive/${name}`, data: `contents of ${name}`, ...extra });

  it('lists the damaged file with the zip it is in, and never uploads it or marks it done', async () => {
    const archives = await open({ [PART]: [drive('good.txt'), drive('stored.jpg', { flip: true }), drive('deflated.docx', { deflate: true, crc: 7 })] });
    const storage = memoryStorage();
    const r = await run(archives, storage);
    expect(r.outcome).toBe('done');
    expect([...r.uploads.keys()]).toEqual(['Google Takeout/Drive/good.txt']);
    expect(r.progress.failures).toEqual(['stored.jpg', 'deflated.docx'].map((name) => expect.objectContaining({
      name, dir: 'Google Takeout/Drive', zip: { file: PART, code: 'damaged' },
    })));
    expect(r.progress).toMatchObject({ total: 3, done: 3 });
    // The next import leaves out the good one alone.
    const next = await run(archives, storage);
    expect(next.progress).toMatchObject({ resumed: 1, failures: [expect.anything(), expect.anything()] });
    expect(next.uploads.size).toBe(0);
  });

  it('imports it from a good copy of the zip when the import is continued', async () => {
    const full = { upload: async () => { throw new UploadError('Storage limit reached', 413); } };
    const files = (flip: boolean) => ({ [PART]: [drive('a.jpg', { flip }), drive('b.jpg'), drive('c.jpg')] });
    const storage = memoryStorage();
    let sent = 0;
    // b.jpg lands, then the workspace is full: the run stops and keeps its record.
    const first = await run(await open(files(true)), storage, { upload: async (_b, t) => (sent++ === 0 ? `file:${t.name}` : full.upload()) });
    expect(first.outcome).toBe('stopped');
    const second = await run(await open(files(false)), storage);
    expect(second.outcome).toBe('done');
    expect(second.uploads.get('Google Takeout/Drive/a.jpg')).toBe('contents of a.jpg');
    expect(second.progress.failures).toEqual([]);
    expect(second.uploads.size).toBe(2);
  });

  it('goes on to the good files however many in a row are damaged', async () => {
    const bad = Array.from({ length: STOP_AFTER * 3 }, (_, i) => drive(`a-${i}.jpg`, { flip: true }));
    const r = await run(await open({ [PART]: [...bad, drive('z.jpg')] }));
    expect(r.outcome).toBe('done');
    expect(r.stoppedBecause).toBeNull();
    expect([...r.uploads.keys()]).toEqual(['Google Takeout/Drive/z.jpg']);
    expect(r.progress.failures).toHaveLength(bad.length);
  });

  it('gives up the date for a damaged note, never the photo', async () => {
    // As in a real export, no two notes are the same: each one names its photo.
    const note = (title: string) => JSON.stringify({ title, photoTakenTime: { timestamp: '1563096600' } });
    const trip = (name: string, data: string, extra: Partial<FixtureEntry> = {}) => ({ name: `Takeout/Google Photos/Trip/${name}`, data, ...extra });
    const r = await run(await open({
      [PART]: [
        trip('a.jpg', 'A'), trip('a.jpg.json', note('a.jpg'), { flip: true }),
        trip('b.jpg', 'B'), trip('b.jpg.json', note('b.jpg'), { deflate: true, crc: 7 }),
        trip('c.jpg', 'C'), trip('c.jpg.json', note('c.jpg'), { deflate: true }),
      ],
    }));
    expect([...r.uploads.keys()].sort()).toEqual(['a', 'b', 'c'].map((n) => `Google Takeout/Google Photos/Trip/${n}.jpg`));
    expect(r.meta.map((m) => m.file_id)).toEqual(['file:c.jpg']);
    expect(r.progress.failures).toEqual([]);
  });

  describe('of which there is another copy', () => {
    const FRESH = PART.replace('.zip', ' (1).zip');
    const NEXT = 'takeout-20261101T122519Z-4-001.zip';
    const note = (timestamp: string) => JSON.stringify({ photoTakenTime: { timestamp } });
    /** A photo and its note, as Google writes them into an album and once more into the year folder. */
    const album = (extra: Partial<FixtureEntry> = {}, noteExtra: Partial<FixtureEntry> = {}): FixtureEntry[] => [
      { name: 'Takeout/Google Photos/Trip/IMG_1.jpg', data: 'pixels', ...extra },
      { name: 'Takeout/Google Photos/Trip/IMG_1.jpg.json', data: note('1563096600'), ...noteExtra },
      { name: 'Takeout/Google Photos/Trip/metadata.json', data: '{"title":"Trip"}' },
    ];
    const year = (extra: Partial<FixtureEntry> = {}): FixtureEntry[] => [
      { name: 'Takeout/Google Photos/Photos from 2019/IMG_1.jpg', data: 'pixels', ...extra },
      { name: 'Takeout/Google Photos/Photos from 2019/IMG_1.jpg.json', data: note('1563096600') },
    ];
    const inAlbum = 'Google Takeout/Google Photos/Trip/IMG_1.jpg';
    const inYear = 'Google Takeout/Google Photos/Photos from 2019/IMG_1.jpg';

    it.each([
      ['the album', album({ flip: true }), year()],
      ['the year folder', album(), year({ flip: true })],
    ])('imports a photo that is damaged in %s from the other copy, once, and reports nothing', async (_, a, y) => {
      const inOneZipOrTwo: Record<string, FixtureEntry[]>[] = [{ [PART]: [...a, ...y] }, { [PART]: a, [NEXT]: y }];
      for (const parts of inOneZipOrTwo) {
        const r = await run(await open(parts));
        expect(r.progress.failures).toEqual([]);
        expect([...r.uploads]).toEqual([[inAlbum, 'pixels']]);
        expect(r.meta).toEqual([expect.objectContaining({ captured_at: expect.stringMatching(/^2019-07-1\dT/) })]);
      }
    });

    it.each([
      ['the album', album({ flip: true }), year()],
      ['the year folder', album(), year({ flip: true, deflate: true })],
    ])('imports it into both folders when both copies are wanted and the one in %s is damaged', async (_, a, y) => {
      const r = await run(await open({ [PART]: [...a, ...y] }), memoryStorage(), {}, false);
      expect(r.progress.failures).toEqual([]);
      expect(Object.fromEntries(r.uploads)).toEqual({ [inAlbum]: 'pixels', [inYear]: 'pixels' });
    });

    it('names the zip to download again when every copy is damaged', async () => {
      const r = await run(await open({ [PART]: album({ flip: true }), [NEXT]: year({ flip: true }) }));
      expect(r.progress.failures).toEqual([expect.objectContaining({ name: 'IMG_1.jpg', dir: 'Google Takeout/Google Photos/Trip', zip: { file: PART, code: 'damaged' } })]);
      expect(r.uploads.size).toBe(0);
    });

    it.each([[[PART, FRESH]], [[FRESH, PART]]])('takes it from the second download of the zip, chosen together with the damaged one (%s)', async (order) => {
      const parts = { [PART]: [drive('a.txt', { flip: true }), drive('b.txt')], [FRESH]: [drive('a.txt'), drive('b.txt')] };
      const r = await run(await open(Object.fromEntries(order.map((name) => [name, parts[name]]))));
      expect(r.progress.failures).toEqual([]);
      expect(Object.fromEntries(r.uploads)).toEqual({ 'Google Takeout/Drive/a.txt': 'contents of a.txt', 'Google Takeout/Drive/b.txt': 'contents of b.txt' });
    });

    it('keeps the date when only one copy of the note is damaged', async () => {
      const r = await run(await open({ [PART]: [...album({}, { flip: true }), ...year()] }));
      expect(r.meta).toEqual([expect.objectContaining({ captured_at: expect.stringMatching(/^2019-07-1\dT/) })]);
    });

    it('never takes another file for a copy because it is as long', async () => {
      const r = await run(await open({ [PART]: [drive('a.txt', { data: 'one', flip: true }), drive('b.txt', { data: 'two' })] }));
      expect(r.progress.failures.map((f) => f.name)).toEqual(['a.txt']);
      expect([...r.uploads]).toEqual([['Google Takeout/Drive/b.txt', 'two']]);
    });

    it('goes on with the good files when the zip with the other copy has gone', async () => {
      const [damaged, gone] = await open({ [PART]: [...album({ flip: true }), drive('z.txt')], [NEXT]: year() });
      gone.file.slice = () => ({ arrayBuffer: () => Promise.reject(new DOMException('The requested file could not be read', 'NotReadableError')) }) as Blob;
      const r = await run([damaged, gone]);
      expect(r.outcome).toBe('done');
      expect(r.progress.failures).toEqual([expect.objectContaining({ name: 'IMG_1.jpg', zip: { file: PART, code: 'damaged' } })]);
      expect([...r.uploads.keys()]).toEqual(['Google Takeout/Drive/z.txt']);
    });
  });

  it('stops when a zip can no longer be read, and says which one', async () => {
    const [archive] = await open({ [PART]: Array.from({ length: 20 }, (_, i) => drive(`${i}.txt`)) });
    // What a browser answers for a file that was moved, renamed or unplugged after it was chosen.
    archive.file.slice = () => ({ arrayBuffer: () => Promise.reject(new DOMException('The requested file could not be read', 'NotReadableError')) }) as Blob;
    const r = await run([archive]);
    expect(r.outcome).toBe('stopped');
    expect(r.stoppedBecause).toMatchObject({ zip: { file: PART, code: 'unreadable' } });
    expect(r.uploads.size).toBe(0);
  });

  it('stops when the browser has no room to inflate anything more, rather than failing every file', async () => {
    const archives = await open({ [PART]: Array.from({ length: 20 }, (_, i) => drive(`${i}.txt`)) });
    const r = await run(archives, memoryStorage(), { readEntry: async () => { throw new ZipError('no-room'); } });
    expect(r.outcome).toBe('stopped');
    expect(r.stoppedBecause).toMatchObject({ zip: { code: 'no-room' } });
    expect(r.progress.failures.length).toBeLessThan(20);
  });

  it('skips a finished file only while its bytes are the same', async () => {
    const storage = memoryStorage();
    const stopAfterOne = () => { let sent = 0; return async (_b: Blob, t: { name: string }) => { if (sent++) throw new UploadError('Storage limit reached', 413); return `file:${t.name}`; }; };
    await run(await open({ 'takeout.zip': [drive('a.txt', { data: 'one' }), drive('b.txt')] }), storage, { upload: stopAfterOne() });
    // Same zip name, same zip size, same path: another export of a file that has changed since.
    const again = await run(await open({ 'takeout.zip': [drive('a.txt', { data: 'two' }), drive('b.txt')] }), storage);
    expect(again.uploads.get('Google Takeout/Drive/a.txt')).toBe('two');
  });

  it('still skips what an import paused before an update had finished', async () => {
    const archives = await open({ [PART]: [drive('a.txt'), drive('b.txt')] });
    const storage = memoryStorage();
    const { name, size } = archives[0].file;
    storage.setItem(resumeKey('w1', null), JSON.stringify([`${name}|${size}|Takeout/Drive/a.txt`]));
    const r = await run(archives, storage);
    expect([...r.uploads.keys()]).toEqual(['Google Takeout/Drive/b.txt']);
    expect(r.progress).toMatchObject({ resumed: 1, done: 2 });
  });
});

/** The real upload, against a stand-in for the API and on a clock that the test moves. */
describe('an import at the upload doors', () => {
  let api: UploadApi;
  let importing: TakeoutRun;
  beforeEach(() => {
    // The start of a minute, for the limit that counts by the minute.
    vi.useFakeTimers({ now: Date.UTC(2026, 0, 1) });
    api = new UploadApi();
    api.latency = () => 100;
    vi.stubGlobal('fetch', api.fetch);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  /** One import of files with these sizes: 0.txt, 1.txt and so on. */
  async function run(...sizes: number[]) {
    const archives: Archive[] = [{ file: { name: 'takeout-1-001.zip', size: 99 } as File, entries: sizes.map((size, i) => entry(`Takeout/Drive/${i}.txt`, size)) }];
    const line = new UploadLine();
    const deps: Deps = {
      readEntry: async (_f, e) => new Blob([new Uint8Array(e.size)]),
      ensureFolder: async (path) => path,
      upload: (blob, t) => uploadBlob(blob, { workspaceId: 'w1', ...t }, line),
      postMeta: async () => {},
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    };
    const it = importing = new TakeoutRun(archives, buildPlan(archives), { workspaceId: 'w1', destFolderId: null, applyDates: true }, deps);
    const start = Date.now();
    let seconds = 0;
    const end = it.run().finally(() => { seconds = (Date.now() - start) / 1000; });
    await vi.runAllTimersAsync();
    return { outcome: await end, failures: it.progress.failures, stoppedBecause: it.stoppedBecause, seconds };
  }
  const small = (n: number): number[] => Array(n).fill(10);
  const times = <T>(n: number, what: T): T[] => Array(n).fill(what);
  const namesOf = (requests: Sent[]) => requests.map((r) => r.url.searchParams.get('file_name'));

  /** Nothing failed, and the server holds every file once. */
  function expectAll(r: Awaited<ReturnType<typeof run>>, n: number) {
    expect(r).toMatchObject({ outcome: 'done', failures: [] });
    expect(api.stored.map((f) => Number(f.name.slice(0, -4))).sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i));
  }

  it('sends 1,000 small files in 1,002 requests, each under a key of its own', async () => {
    expectAll(await run(...small(1_000)), 1_000);
    // One file asks whether there is a door, the two beside it do not wait for that.
    expect(api.at('init')).toHaveLength(2);
    expect(api.sent).toHaveLength(1_002);
    expect(new Set(api.keys()).size).toBe(998);
  });

  it('loses nothing and stores nothing twice when answers get lost', async () => {
    api.next.file.push(...Array.from({ length: 30 }, (_, i) => (i % 5 === 4 ? 'lost' as const : null)));
    expectAll(await run(...small(40)), 40);
    expect(api.at('file').filter((r) => r.status === undefined)).toHaveLength(6);
  });

  it('finds a file stored once the line is back, however often it was tried meanwhile', async () => {
    api.next.file.push('lost', 'blocked', 'blocked', 'blocked');
    api.next.init.push('blocked', 'blocked');
    const r = await run(10);
    expectAll(r, 1);
    expect(r.seconds).toBeGreaterThan(8);
    expect(new Set(api.keys()).size).toBe(1);
  });

  it('keeps the key of a file from try to try', async () => {
    api.next.file.push(...times(2, fromDoor(refusal(503, 'Storage is busy', {}, { 'Retry-After': '1' }))));
    expectAll(await run(10), 1);
    expect(api.log).toEqual(times(3, 'PUT /api/upload/file'));
    expect(new Set(api.keys()).size).toBe(1);
  });

  describe('too many requests', () => {
    it('for one file make all three wait', async () => {
      api.next.file.push(null, null, null, null, tooMany(42));
      expectAll(await run(...small(20)), 20);
      const refused = api.at('file')[4];
      expect(refused.status).toBe(429);
      const heard = refused.at + 100;
      expect(api.sent.filter((r) => r.at > heard && r.at < heard + 5_000)).toEqual([]);
      expect(api.sent.filter((r) => r.at === heard + 5_000)).toHaveLength(3);
    });

    it('are no failures, however many in a row', async () => {
      api.next.file.push(null, null, ...times(STOP_AFTER * 3, tooMany(42)));
      expectAll(await run(...small(20)), 20);
      expect(api.at('file').filter((r) => r.status === 429)).toHaveLength(STOP_AFTER * 3);
    });

    it('slow an import down to what the server takes, and no more than that', async () => {
      api.perMinute = 300;
      const r = await run(...small(700));
      expectAll(r, 700);
      // 300 in the first minute, then five a second: 140 s at best.
      expect(r.seconds).toBeLessThan(170);
      expect(api.sent.filter((r) => r.status === 429).length).toBeLessThan(100);
    });

    it.each([
      ['20 at once', 20],
      ['one at a time', 1],
    ])('for a role, which counts the parts of a large file too, slow an import down and start no upload over: %s', async (_uploads, slots) => {
      api.everyRequest = true;
      api.perMinute = 60;
      api.slots = slots;
      api.slotsFull = ROLE_FULL;
      api.parts = { part_size: MB / 2, parallel_parts: true };
      const r = await run(...times(8, 10 * MB), ...small(40));
      expectAll(r, 48);
      expect(api.sent.filter((q) => q.door === 'part' && q.status === 200)).toHaveLength(8 * 20);
      expect(api.at('part').filter((q) => q.status === 429).length).toBeGreaterThan(STOP_AFTER);
    });
  });

  it.each([
    ['the workspace', SLOTS_FULL],
    ['the role', ROLE_FULL],
  ])('waits for its turn while others take all slots of %s, and sends the bytes of a file once at most for a no', async (_whose, full) => {
    api.slotsFull = full;
    // One slot from the first second to the thirtieth: two of the three find none.
    setTimeout(() => { api.slots = 1; }, 1_050);
    setTimeout(() => { api.slots = 20; }, 30_000);
    expectAll(await run(...small(1_000)), 1_000);
    const refused = (door: Door) => namesOf(api.at(door).filter((r) => r.status === full.status));
    expect(refused('init').length).toBeGreaterThan(STOP_AFTER);
    expect(refused('file').length).toBeGreaterThan(0);
    expect(new Set(refused('file')).size).toBe(refused('file').length);
    // Only a file that found no slot takes the long way, not the ones after it.
    expect(api.sent.at(-1)!.door).toBe('file');
    expect(api.at('init').length - refused('init').length).toBeLessThan(20);
  });

  it.each([
    ['the workspace', SLOTS_FULL],
    ['the role', ROLE_FULL],
  ])('keeps two uploads going when %s takes only two at once', async (_whose, full) => {
    api.slots = 2;
    api.slotsFull = full;
    const r = await run(...small(600));
    expectAll(r, 600);
    // Two at a time, a tenth of a second each: 30 s, and at most one more wait of 3 s for the last file.
    expect(r.seconds).toBeLessThan(34);
  });

  it.each([
    ['the workspace', SLOTS_FULL],
    ['the role', ROLE_FULL],
  ])('waits as long as it takes while a file of its own holds the only slot of %s', async (_whose, full) => {
    api.slots = 1;
    api.slotsFull = full;
    api.latency = (r) => (r.door === 'put' ? 20 * 60_000 : 100);
    const r = await run(...times(3, 9 * MB), ...small(5));
    expectAll(r, 8);
    // One after the other, 20 minutes each.
    expect(Math.floor(r.seconds / 60)).toBe(60);
  });

  it('waits 16 minutes for a slot that somebody else holds, from when its own upload has ended', async () => {
    api.slots = 1;
    api.latency = (r) => (r.door === 'put' ? 20 * 60_000 : 100);
    setTimeout(() => { api.slots = 0; }, 60_000);
    const r = await run(9 * MB, 10);
    expect(r).toMatchObject({ outcome: 'done', failures: [{ name: '1.txt' }] });
    expect(Math.floor(r.seconds / 60)).toBe(20 + 16);
  });

  it.each([
    ['the workspace', SLOTS_FULL],
    ['the role', ROLE_FULL],
  ])('leaves a file that waits for a slot of %s for later when it is paused', async (_whose, full) => {
    api.slots = 1;
    api.slotsFull = full;
    api.latency = (r) => (r.door === 'put' ? 20 * 60_000 : 100);
    setTimeout(() => importing.pause(), 60_000);
    const r = await run(...times(3, 9 * MB), ...small(5));
    expect(r).toMatchObject({ outcome: 'paused', failures: [] });
    // The one under way gets done, and the others count as not yet imported.
    expect(Math.floor(r.seconds / 60)).toBe(20);
    expect(api.stored).toHaveLength(1);
    expect(importing.progress).toMatchObject({ done: 1, total: 8 });
  });

  it('is paused within seconds, also while somebody else holds every slot', async () => {
    api.slots = 0;
    setTimeout(() => importing.pause(), 60_000);
    const r = await run(...small(5));
    expect(r).toMatchObject({ outcome: 'paused', failures: [] });
    expect(r.seconds).toBeLessThan(64);
    expect(importing.progress).toMatchObject({ done: 0, total: 5 });
  });

  it('names a file that fails for another reason, also when it has been paused meanwhile', async () => {
    api.always.put = refusal(500, 'Upload failed');
    setTimeout(() => importing.pause(), 1_000);
    const r = await run(9 * MB);
    expect(r.failures.map((f) => f.name)).toEqual(['0.txt']);
  });

  it('waits no longer than that for a slot that a failed try of its own has left behind', async () => {
    api.slots = 1;
    api.next.put.push(refusal(500, 'Upload failed'));
    const r = await run(9 * MB, 9 * MB);
    expect(r.failures.map((f) => f.name).sort()).toEqual(['0.txt', '1.txt']);
    expect(Math.floor(r.seconds / 60)).toBe(16);
  });

  it('tries a file that fails for another reason twice more and no longer, also while one of its own holds a slot', async () => {
    api.always.file = refusal(500, 'Upload failed');
    api.latency = (r) => (r.door === 'put' ? 20 * 60_000 : 100);
    const r = await run(9 * MB, 10);
    expect(r).toMatchObject({ outcome: 'done', failures: [{ name: '1.txt' }] });
    expect(api.at('file')).toHaveLength(3);
  });

  it.each([
    ['does not know the door', refusal(404, 'Not found'), 1],
    ['does not allow the key', 'blocked' as const, 2],
  ])('asks a server that %s once, not once per file', async (_what, fate, asked) => {
    api.always.file = fate;
    expectAll(await run(...small(40)), 40);
    expect(api.at('file')).toHaveLength(asked);
    expect(api.at('init')).toHaveLength(40);
  });

  it.each([
    ['signed out', refusal(401, 'Not authenticated')],
    ['no permission', fromDoor(refusal(403, "You don't have upload permission in this workspace"))],
    ['over a limit of the role', fromDoor(refusal(413, 'This role does not permit files larger than 5 bytes'))],
    ['out of space', fromDoor(refusal(507, 'Storage limit reached'))],
  ])('stops at the first refusal that holds for every file: %s', async (_why, answer) => {
    api.next.file.push(...times(5, null));
    api.always.file = answer;
    const r = await run(...small(100));
    expect(r).toMatchObject({ outcome: 'stopped', stoppedBecause: { reason: (answer.body as { error: string }).error } });
    // The five that went well, and the three that were under way when the no came.
    expect(r.failures.length).toBeLessThanOrEqual(3);
    expect(new Set(namesOf(api.at('file'))).size).toBeLessThanOrEqual(8);
  });

  it('stops after eight other refusals in a row', async () => {
    api.next.file.push(...times(5, null));
    api.always.file = fromDoor(refusal(400, 'Storage limit reached', { code: 'quota_exceeded' }));
    const r = await run(...small(100));
    expect(r).toMatchObject({ outcome: 'stopped', stoppedBecause: { reason: 'Storage limit reached' } });
    expect(r.failures.length).toBeGreaterThanOrEqual(STOP_AFTER);
    expect(r.failures.length).toBeLessThanOrEqual(STOP_AFTER + 2);
    // A failed file was sent once: this kind of no does not pass.
    expect(api.at('file')).toHaveLength(5 + r.failures.length);
  });
});
