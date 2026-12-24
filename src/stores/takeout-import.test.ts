import { File as DiskFile } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserStorage, resumeKey } from '@/lib/takeout/record';
import { makeZip, type FixtureEntry } from '@/lib/takeout/zip-fixture';
import { useTakeoutImport } from './takeout-import';

/** Real zips through the real store and reader; only the server is a stand-in. */
const PART = 'takeout-20261101T122519Z-3-001.zip';
const initial = useTakeoutImport.getState();
const state = useTakeoutImport.getState;

/** A zip on the user's disk. jsdom's own File cannot be read as a stream. */
const zip = (entries: FixtureEntry[], name = PART) => new DiskFile([makeZip(entries)], name) as unknown as File;
const drive = (name: string, extra: Partial<FixtureEntry> = {}): FixtureEntry => ({ name: `Takeout/Drive/${name}`, data: `contents of ${name}`, ...extra });

/** Where an upload starts. A small file goes through the first one, unless another file is still finding out whether the server has it. */
const DOORS = ['/api/upload/file', '/api/upload/init'];

interface Refusal { status: number; body: string }

/** dosya's API: takes every upload, unless `refuse` has an answer for the path. */
function server(refuse: (path: string, method: string) => Refusal | undefined = () => undefined) {
  const stored = new Map<string, string>();
  const names: string[] = [];
  sent = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname: path, searchParams } = new URL(String(input), 'http://localhost');
    const no = refuse(path, init?.method ?? 'GET');
    if (no) return new Response(no.body, { status: no.status });
    const json = (body: object) => new Response(JSON.stringify({ ok: true, ...body }));
    if (path === '/api/folders') {
      const { parent_id } = JSON.parse(String(init!.body));
      return json({ folder: { id: parent_id ? `${parent_id}_takeout` : 'fld_1' } });
    }
    if (path === '/api/folders/fld_backup') return json({ folder: { id: 'fld_backup', name: 'Backup', parent_id: null, is_deleted: 0 } });
    if (path.startsWith('/api/folders/')) {
      const id = path.split('/').pop()!;
      return json({ folder: { id, name: 'Google Takeout', parent_id: id === 'fld_1' ? null : id.replace('_takeout', ''), is_deleted: 0 } });
    }
    if (path === '/api/upload/init') {
      const body = JSON.parse(String(init!.body));
      names.push(body.file_name);
      workspaces.push(body.workspace_id);
      return json({ upload_url: `/api/upload/${names.length - 1}` });
    }
    const inOne = searchParams.get('file_name');
    if (inOne) workspaces.push(searchParams.get('workspace_id')!);
    const name = inOne ?? names[Number(path.split('/').pop())];
    const blob = init!.body as Blob;
    stored.set(name, await blob.text());
    sent.push(name);
    return json({ file: { id: `file_${name}`, size_bytes: blob.size } });
  }));
  return stored;
}

async function importZips(...files: File[]) {
  state().addFiles(files);
  await vi.waitFor(() => expect(state().archives.every((a) => a.status !== 'reading')).toBe(true));
  await state().start('ws_1');
}

/** Which workspace each upload went to. */
let workspaces: string[] = [];
/** The name of each file that arrived at the latest server, once for every time it was sent. */
let sent: string[] = [];
/** The requests made so far, as "GET /api/folders/fld_1". */
const requests = () => vi.mocked(fetch).mock.calls.map(([input, init]) => `${init?.method ?? 'GET'} ${new URL(String(input), 'http://localhost').pathname}`);

/** The page is loaded anew: what was in the tab is gone, what is in the browser's storage stays. */
const reload = () => useTakeoutImport.setState(initial, true);

async function choose(...files: File[]) {
  state().addFiles(files);
  await vi.waitFor(() => expect(state().archives.every((a) => a.status !== 'reading')).toBe(true));
  await state().lookUp('ws_1');
}

beforeEach(() => { localStorage.clear(); workspaces = []; });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); useTakeoutImport.setState(initial, true); });

describe('importing a Takeout export', () => {
  it('leaves a damaged file out, names it with its zip, and imports the rest', async () => {
    const stored = server();
    await importZips(zip([drive('good.txt'), drive('photo.jpg', { flip: true }), drive('report.docx', { deflate: true })]));
    expect(state().phase).toBe('done');
    expect([...stored]).toEqual([['good.txt', 'contents of good.txt'], ['report.docx', 'contents of report.docx']]);
    expect(state().progress!.failures).toEqual([
      expect.objectContaining({ name: 'photo.jpg', dir: 'Google Takeout/Drive', kind: 'file', zip: { file: PART, code: 'damaged' } }),
    ]);
  });

  it('sends a file again under the same key', async () => {
    let busy = 2;
    const stored = server((path) => (path === '/api/upload/file' && busy-- > 0 ? { status: 503, body: '{"ok":false,"error":"Storage is busy"}' } : undefined));
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const over = importZips(zip([drive('a.txt')]));
    await vi.waitFor(async () => { await vi.advanceTimersByTimeAsync(2_000); expect(state().phase).toBe('done'); }, { timeout: 20_000 });
    await over;
    expect(state().progress!.failures).toEqual([]);
    expect([...stored.keys()]).toEqual(['a.txt']);
    const keys = vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('/api/upload/file?')).map(([, init]) => new Headers(init!.headers).get('X-Dosya-Idempotency-Key'));
    expect(keys).toHaveLength(3);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Set(keys).size).toBe(1);
  });

  it('asks an older server once per import whether it takes a file in one request', async () => {
    let asked = 0;
    const stored = server((path) => (path === '/api/upload/file' ? (asked++, { status: 404, body: '{"ok":false,"error":"Not found"}' }) : undefined));
    await importZips(zip(['a.txt', 'b.txt', 'c.txt', 'd.txt', 'e.txt'].map((name) => drive(name))));
    expect(state().phase).toBe('done');
    expect(stored.size).toBe(5);
    expect(asked).toBe(1);
    // By the next import the server may be a newer one.
    state().reset();
    await importZips(zip([drive('f.txt')]));
    expect(state().phase).toBe('done');
    expect(stored.size).toBe(6);
    expect(asked).toBe(2);
  });

  it('says why in words when the folder may not be written to', async () => {
    server((path) => (path === '/api/folders' ? { status: 403, body: '{"ok":false,"error":"folder_locked"}' } : undefined));
    await importZips(zip([drive('a.txt'), drive('b.txt')]));
    expect(state().phase).toBe('stopped');
    expect(state().stoppedBecause).toEqual({ reason: 'This folder is locked. Enter its password to open it.' });
  });

  it('does not call a zip damaged when the disk cannot read it', async () => {
    server();
    const file = zip([drive('a.txt')]);
    file.slice = () => ({ arrayBuffer: () => Promise.reject(new DOMException('The requested file could not be read', 'NotReadableError')) }) as Blob;
    await importZips(file);
    expect(state().archives).toEqual([expect.objectContaining({ status: 'error', error: 'unreadable' })]);
  });
});

describe('importing an export again', () => {
  const part = (n: number, copy = '') => `takeout-20261101T122519Z-${n}-001${copy}.zip`;
  const damaged = () => zip([drive('a.txt'), drive('b.txt', { flip: true }), drive('c.txt')], part(1));
  const good = () => zip([drive('a.txt'), drive('b.txt'), drive('c.txt')], part(1, ' (1)'));

  it('uploads only the damaged file from a second download of the zip, and says beforehand what stays out', async () => {
    server();
    await importZips(damaged());
    state().reset();
    const stored = server();
    await choose(good());
    expect(state().earlier).toMatchObject({ files: 2, rest: { driveFiles: 1, bytes: 'contents of b.txt'.length } });
    expect(stored.size).toBe(0);
    await state().start('ws_1');
    expect([...stored.keys()]).toEqual(['b.txt']);
    expect(state().progress).toMatchObject({ total: 3, done: 3, resumed: 2, failures: [] });
    // Once more, with everything in by now.
    state().reset();
    await choose(good());
    expect(state().earlier).toMatchObject({ files: 3, rest: { driveFiles: 0, bytes: 0 } });
  });

  it('uploads the rest as well when asked, before or after', async () => {
    server();
    await importZips(damaged());
    reload();
    server();
    await choose(good());
    state().setOption('again', true);
    await state().start('ws_1');
    expect(sent.sort()).toEqual(['a.txt', 'b.txt', 'c.txt']);
    expect(state().progress).toMatchObject({ resumed: 0, done: 3 });

    localStorage.clear();
    reload();
    server();
    await importZips(damaged());
    reload();
    server();
    await importZips(good());
    expect(state().progress!.resumed).toBe(2);
    state().setOption('again', true);
    await state().start('ws_1');
    // The one that came in a moment ago is not sent twice.
    expect(sent.sort()).toEqual(['a.txt', 'b.txt', 'c.txt']);
    expect(state()).toMatchObject({ phase: 'done', progress: { resumed: 0, done: 3 }, earlier: { files: 0, rest: { driveFiles: 3 } } });
  });

  it('uploads everything once the folder is in the trash or gone for good', async () => {
    for (const answer of [{ status: 200, body: '{"ok":true,"folder":{"id":"fld_1","name":"Google Takeout","is_deleted":1}}' }, { status: 404, body: '{"ok":false,"error":"Folder not found"}' }]) {
      localStorage.clear();
      reload();
      server();
      await importZips(damaged());
      reload();
      const stored = server((path) => (path === '/api/folders/fld_1' ? answer : undefined));
      await choose(good());
      expect(state().earlier!.files).toBe(0);
      await state().start('ws_1');
      expect([...stored.keys()].sort()).toEqual(['a.txt', 'b.txt', 'c.txt']);
      expect(state().progress!.resumed).toBe(0);
    }
  });

  it('leaves them out, and says so, when the server will not tell', async () => {
    server();
    await importZips(damaged());
    reload();
    const stored = server((path, method) => (method === 'GET' ? { status: 500, body: '{"ok":false}' } : undefined));
    await importZips(good());
    expect([...stored.keys()]).toEqual(['b.txt']);
    expect(state().progress!.resumed).toBe(2);
  });

  it('uploads only what a zip holds that did not finish downloading the first time', async () => {
    const stored = server();
    const cutOff = new DiskFile(['PK'], part(4)) as unknown as File;
    const parts = [1, 2, 3].map((n) => zip([drive(`${n}.txt`)], part(n)));
    await importZips(...parts, cutOff);
    expect([...stored.keys()].sort()).toEqual(['1.txt', '2.txt', '3.txt']);
    reload();
    const second = server();
    await importZips(...parts, zip([drive('4.txt')], part(4, ' (1)')));
    expect([...second.keys()]).toEqual(['4.txt']);
  });

  it('says nothing more about zips that were taken off the list', async () => {
    server();
    await importZips(damaged());
    reload();
    server();
    const notAZip = new DiskFile(['hello'], 'letter.zip') as unknown as File;
    await choose(good(), notAZip);
    state().setOption('again', true);
    expect(state().earlier!.files).toBe(2);
    // The answer to this one comes when the zip is gone.
    const lookUp = state().lookUp('ws_1');
    state().removeArchive(state().archives.findIndex((a) => a.status === 'ok'));
    await lookUp;
    expect(state()).toMatchObject({ phase: 'ready', plan: null, earlier: null, again: false, checking: false });
  });

  it('does not ask the server anything when nothing was imported before', async () => {
    server();
    await choose(good());
    expect(requests()).toEqual([]);
    expect(state()).toMatchObject({ earlier: null, checking: false });
  });

  it('works on when the browser keeps nothing', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    try {
      server();
      await importZips(damaged());
      state().reset();
      const stored = server();
      await importZips(good());
      expect([...stored.keys()]).toEqual(['b.txt']);
    } finally {
      setItem.mockRestore();
      browserStorage.removeItem(resumeKey('ws_1', null));
    }
  });
});

describe('where an import goes', () => {
  const files = ['a.txt', 'b.txt', 'c.txt', 'd.txt', 'e.txt'].map((name) => drive(name));

  it('stays in the workspace it was started in, whichever one is open when it goes on', async () => {
    let room = 1;
    const refuse = (path: string) => (DOORS.includes(path) && room-- <= 0 ? { status: 413, body: '{"ok":false,"error":"Storage limit reached"}' } : undefined);
    const stored = server(refuse);
    await importZips(zip(files));
    expect(state().phase).toBe('stopped');
    room = Infinity;
    await state().start('ws_other');
    expect(state().phase).toBe('done');
    expect(stored.size).toBe(5);
    expect(new Set(workspaces)).toEqual(new Set(['ws_1']));
    // To the person this was one import.
    expect(state().progress).toMatchObject({ resumed: 0, done: 5 });
  });

  const EVERYTHING = [...files, drive('x.txt')];
  const TOP_LEVEL = { id: null, name: '' };
  const BACKUP = { id: 'fld_backup', name: 'Backup' };
  /** The person picks a folder, and the page says what is in there. */
  const pick = async (id: string | null, name: string) => {
    state().setDest(id, name, 'ws_1');
    await vi.waitFor(() => expect(state().checking).toBe(false));
  };
  /** An answer about a folder: the ids are fld_1 for the Google Takeout folder at the top level, and fld_backup_takeout for the one in Backup. */
  const folder = (id: string, over: object) => (path: string) => (
    path === `/api/folders/${id}` ? { status: 200, body: JSON.stringify({ ok: true, folder: { id, name: 'Google Takeout', parent_id: null, is_deleted: 0, ...over } }) } : undefined
  );

  const intoBackup = async () => {
    server();
    state().setDest('fld_backup', 'Backup', 'ws_1');
    await importZips(zip([...files, drive('x.txt', { flip: true })]));
    expect(state().phase).toBe('done');
    reload();
  };

  it('is the folder the same files went to before, until the person picks one', async () => {
    await intoBackup();
    server();
    await choose(zip(EVERYTHING));
    expect(state().dest).toEqual(BACKUP);
    expect(state().earlier!.files).toBe(5);

    await pick(null, '');
    expect(state().dest).toEqual(TOP_LEVEL);
    expect(state().earlier!.files).toBe(0);
  });

  it('is that folder as well when the import had only just begun there, or was one of its parts', async () => {
    const part = (n: number) => `takeout-20261101T122519Z-${n}-001.zip`;
    let room = 1;
    server((path) => (DOORS.includes(path) && room-- <= 0 ? { status: 413, body: '{"ok":false,"error":"Storage limit reached"}' } : undefined));
    state().setDest('fld_backup', 'Backup', 'ws_1');
    await importZips(zip(EVERYTHING));
    expect(state().phase).toBe('stopped');
    reload();
    server();
    await choose(zip(EVERYTHING));
    expect(state()).toMatchObject({ dest: BACKUP, earlier: { files: 1 } });

    localStorage.clear();
    reload();
    state().setDest('fld_backup', 'Backup', 'ws_1');
    await importZips(zip([drive('1.txt')], part(1)));
    expect(state().phase).toBe('done');
    reload();
    await choose(zip([drive('1.txt')], part(1)), zip(EVERYTHING, part(2)));
    expect(state()).toMatchObject({ dest: BACKUP, earlier: { files: 1 } });
  });

  it('is not that folder because of a file or two that another export has as well', async () => {
    server();
    state().setDest('fld_backup', 'Backup', 'ws_1');
    await importZips(zip([drive('a.txt'), drive('b.txt'), drive('old.txt', { flip: true })], 'takeout-20260901T080000Z-1-001.zip'));
    reload();
    server();
    await choose(zip(EVERYTHING));
    expect(state()).toMatchObject({ dest: TOP_LEVEL, earlier: { files: 0 } });
    // Half of the files there are more than that.
    reload();
    await choose(zip([drive('a.txt'), drive('b.txt'), drive('c.txt'), drive('d.txt')]));
    expect(state()).toMatchObject({ dest: BACKUP, earlier: { files: 2 } });
  });

  it('is the folder in which the files still are', async () => {
    server();
    await importZips(zip([...files, drive('x.txt', { flip: true })]));
    reload();
    await intoBackup();
    // The one at the top level has been deleted since.
    server(folder('fld_1', { is_deleted: 1 }));
    await choose(zip(EVERYTHING));
    expect(state()).toMatchObject({ dest: BACKUP, earlier: { files: 5 } });
    // Now it is the one in Backup, and Backup itself is still there.
    reload();
    localStorage.removeItem(resumeKey('ws_1', null));
    server(folder('fld_backup_takeout', { is_deleted: 1 }));
    await choose(zip(EVERYTHING));
    expect(state()).toMatchObject({ dest: TOP_LEVEL, earlier: { files: 0 } });
  });

  it.each([
    ['Backup', null, BACKUP, 'fld_1'],
    ['the top level', BACKUP, TOP_LEVEL, 'fld_backup_takeout'],
  ])('knows the files when the imported folder was moved to where the person wants the rest: %s', async (_, first, then, imported) => {
    server();
    if (first) state().setDest(first.id, first.name, 'ws_1');
    await importZips(zip([...files, drive('x.txt', { flip: true })]));
    reload();
    const stored = server(folder(imported, { parent_id: then.id }));
    await choose(zip(EVERYTHING));
    await pick(then.id, then.name);
    expect(state()).toMatchObject({ dest: then, earlier: { files: 5 } });
    await state().start('ws_1');
    expect([...stored.keys()]).toEqual(['x.txt']);
    // That one is known the next time, in this tab and after the page was loaded anew.
    state().reset();
    await choose(zip(EVERYTHING));
    expect(state()).toMatchObject({ dest: then, earlier: { files: 6 } });
    reload();
    await choose(zip(EVERYTHING));
    await pick(then.id, then.name);
    expect(state().earlier!.files).toBe(6);
  });

  it.each([
    ['most of it', PART, ['a.txt', 'b.txt', 'c.txt', 'd.txt', 'e.txt', 'x.txt'], 5, ['x.txt']],
    ['a few files of the next export', 'takeout-20261205T080000Z-1-001.zip', ['a.txt', 'b.txt', '1.txt', '2.txt', '3.txt'], 2, ['1.txt', '2.txt', '3.txt']],
  ])('knows the files when the imported folder was moved to the top level, without anybody picking that: %s', async (_, name, names, known, rest) => {
    await intoBackup();
    const stored = server(folder('fld_backup_takeout', { parent_id: null }));
    await choose(zip(names.map((n) => drive(n)), name));
    expect(state()).toMatchObject({ dest: TOP_LEVEL, earlier: { files: known } });
    await state().start('ws_1');
    expect([...stored.keys()].sort()).toEqual(rest);
  });

  it('is where the imported folder is by now, once that was moved', async () => {
    await intoBackup();
    const moved = folder('fld_backup_takeout', { parent_id: 'fld_family' }), family = folder('fld_family', { name: 'Family' });
    const stored = server((path) => moved(path) ?? family(path));
    await choose(zip(EVERYTHING));
    expect(state()).toMatchObject({ dest: { id: 'fld_family', name: 'Family' }, earlier: { files: 5 } });
    await state().start('ws_1');
    expect([...stored.keys()]).toEqual(['x.txt']);
    const parents = vi.mocked(fetch).mock.calls.filter(([to, init]) => init?.method === 'POST' && String(to).endsWith('/api/folders')).map(([, init]) => JSON.parse(String(init!.body)).parent_id);
    expect(new Set(parents)).toEqual(new Set(['fld_family']));
  });

  it.each([
    ['is in another folder', { parent_id: 'fld_other' }],
    ['has been deleted', { parent_id: 'fld_backup', is_deleted: 1 }],
  ])('gets all the files when it is picked and the folder they went into before %s', async (_, over) => {
    server();
    await importZips(zip([...files, drive('x.txt', { flip: true })]));
    reload();
    const stored = server(folder('fld_1', over));
    await choose(zip(EVERYTHING));
    await pick('fld_backup', 'Backup');
    expect(state().earlier!.files).toBe(0);
    await state().start('ws_1');
    expect(stored.size).toBe(6);
  });

  it('is suggested for those files only, also after an import of others', async () => {
    await intoBackup();
    server();
    await choose(zip([drive('other.txt')]));
    await state().start('ws_1');
    state().reset();
    await choose(zip(EVERYTHING));
    expect(state().dest.name).toBe('Backup');
    state().removeArchive(0);
    await choose(zip([drive('another.txt')]));
    expect(state().dest).toEqual(TOP_LEVEL);
  });

  it('stays the same for the next export once an import went into the suggested folder', async () => {
    await intoBackup();
    server();
    await choose(zip(EVERYTHING));
    await state().start('ws_1');
    state().reset();
    await choose(zip([drive('other.txt')]));
    expect(state().dest).toEqual(BACKUP);
  });

  it('does not change under an import that has started', async () => {
    await intoBackup();
    server();
    let answer!: () => void;
    const api = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (String(input).endsWith('/fld_backup')) await new Promise<void>((r) => { answer = r; });
      return api(input, init);
    });
    state().addFiles([zip(EVERYTHING)]);
    await vi.waitFor(() => expect(state().plan).not.toBeNull());
    const lookUp = state().lookUp('ws_1');
    await vi.waitFor(() => expect(answer).toBeTypeOf('function'));
    await state().start('ws_1');
    answer();
    await lookUp;
    expect(state()).toMatchObject({ phase: 'done', dest: { id: null }, checking: false });
  });

  it.each([
    ['is for other files', undefined, 'other.txt'],
    ['is in the trash', { status: 200, body: '{"ok":true,"folder":{"id":"fld_backup","name":"Backup","is_deleted":1}}' }, 'a.txt'],
    ['cannot be asked about', { status: 500, body: '{}' }, 'a.txt'],
  ])('is the top level when the one from before %s', async (_, answer, name) => {
    await intoBackup();
    server((path) => (path === '/api/folders/fld_backup' ? answer : undefined));
    await choose(zip([drive(name)]));
    expect(state().dest).toEqual(TOP_LEVEL);
    expect(state().earlier).toMatchObject({ files: 0 });
  });

  it('is not a folder of another workspace', async () => {
    server();
    await choose(zip(files));
    state().setDest('fld_backup', 'Backup', 'ws_1');
    await state().lookUp('ws_other');
    expect(state().dest).toEqual(TOP_LEVEL);
    // Nor is it when the zips were still being read as it was picked.
    reload();
    state().addFiles([zip(files)]);
    state().setDest('fld_backup', 'Backup', 'ws_1');
    await vi.waitFor(() => expect(state().plan).not.toBeNull());
    await state().lookUp('ws_other');
    expect(state().dest).toEqual(TOP_LEVEL);
  });

  it('is the folder that was picked while the zips were being read, although another workspace was open before', async () => {
    server();
    await choose(zip(files));
    state().reset();
    state().addFiles([zip(files)]);
    state().setDest('fld_family', 'Family', 'ws_2');
    await vi.waitFor(() => expect(state().plan).not.toBeNull());
    await state().lookUp('ws_2');
    expect(state().dest).toEqual({ id: 'fld_family', name: 'Family' });
  });
});
