// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildPlan, type Archive } from './plan';
import { KEEP_DAYS } from './record';
import { newSession, resumeKey, TakeoutRun, type Deps, type RunOptions } from './runner';
import { UploadError } from './upload';
import { entryBlob, fileReader, readZipDirectory, ZipError } from './zip';
import { makeZip, type FixtureEntry } from './zip-fixture';

/** Choosing an export again after an import: real zips and the real run; dosya and the browser's storage are stand-ins. */
const EXPORT = 'takeout-20261101T122519Z';
const PART_1 = `${EXPORT}-1-001.zip`;
const PART_2 = `${EXPORT}-2-001.zip`;
const PART_3 = `${EXPORT}-3-001.zip`;

const memoryStorage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};

interface Folder { id: string; name: string; parent: string | null; trashed: boolean }

/** dosya's side: a tree of folders, and every version of every file in it. */
function dosya() {
  let folders: Folder[] = [];
  const files: { folder: string | null; name: string; text: string }[] = [];
  let made = 0;
  const byId = (id: string | null) => folders.find((f) => f.id === id);
  const pathOf = (id: string | null): string => { const f = byId(id); return f ? `${pathOf(f.parent)}/${f.name}` : ''; };
  const at = (path: string) => folders.find((f) => pathOf(f.id) === `/${path}` && !f.trashed)!;
  const inside = (f: Folder, top: Folder): boolean => f === top || (f.parent !== null && inside(byId(f.parent)!, top));
  return {
    async ensureFolder(path: string, parent: string | null) {
      for (const name of path.split('/')) {
        let folder = folders.find((f) => f.parent === parent && f.name === name && !f.trashed);
        if (!folder) folders.push(folder = { id: `fld_${++made}`, name, parent, trashed: false });
        parent = folder.id;
      }
      return parent!;
    },
    async upload(blob: Blob, to: { folderId: string | null; name: string }) {
      files.push({ folder: to.folderId, name: to.name, text: await blob.text() });
      return `file_${files.length}`;
    },
    folderGone: async (id: string) => byId(id)?.trashed ?? true,
    trash(path: string) { const top = at(path); for (const f of folders) if (inside(f, top)) f.trashed = true; },
    purge(path: string) { const top = at(path); folders = folders.filter((f) => !inside(f, top)); },
    rename(path: string, name: string) { at(path).name = name; },
    move(path: string, parent: string | null) { at(path).parent = parent; },
    idOf: (path: string) => at(path).id,
    /** What the person sees outside the trash: the text of every version of each file, oldest first. Each one counts towards their storage. */
    seen: () => files.reduce<Record<string, string[]>>((all, f) => {
      const folder = byId(f.folder);
      if (!folder || folder.trashed) return all;
      const path = `${pathOf(f.folder)}/${f.name}`;
      return { ...all, [path]: [...(all[path] ?? []), f.text] };
    }, {}),
    /** The files that were stored more than once. */
    twice(): string[] { return Object.entries(this.seen()).filter(([, versions]) => versions.length > 1).map(([path]) => path); },
  };
}

const photo = (name: string, extra: Partial<FixtureEntry> = {}): FixtureEntry => ({ name: `Takeout/Google Photos/Trip/${name}`, data: `pixels of ${name}`, ...extra });
const drive = (name: string, extra: Partial<FixtureEntry> = {}): FixtureEntry => ({ name: `Takeout/Drive/${name}`, data: `text of ${name}`, ...extra });
/** The copy of it that Google puts in the year's folder. */
const inYear = (name: string, extra: Partial<FixtureEntry> = {}): FixtureEntry => ({ ...photo(name, extra), name: `Takeout/Google Photos/Photos from 2019/${name}` });
/** Makes Google Photos the Photos tree, as every real export has it. */
const NOTE: FixtureEntry = photo('a.jpg.json', { data: JSON.stringify({ photoTakenTime: { timestamp: '1563096600' } }) });

async function open(parts: Record<string, FixtureEntry[]>): Promise<Archive[]> {
  return Promise.all(Object.entries(parts).map(async ([name, entries]) => {
    const file = new File([makeZip(entries) as BlobPart], name);
    return { file, entries: await readZipDirectory(fileReader(file), file.size) };
  }));
}

type Given = Partial<RunOptions> & { deps?: Partial<Deps>; onRun?: (run: TakeoutRun) => void; dedupeAlbums?: boolean };

/** One person with one browser: every import follows the ones before it. */
function person(server = dosya(), storage: NonNullable<Deps['storage']> = memoryStorage()) {
  const importZips = async (parts: Record<string, FixtureEntry[]>, { deps, onRun, dedupeAlbums = true, ...opts }: Given = {}) => {
    const archives = await open(parts);
    const sent: string[] = [];
    const upload = deps?.upload ?? server.upload;
    const run = new TakeoutRun(archives, buildPlan(archives, { dedupeAlbums }), { workspaceId: 'w1', destFolderId: null, applyDates: true, ...opts }, {
      readEntry: entryBlob, ensureFolder: server.ensureFolder, folderGone: server.folderGone,
      postMeta: async () => {}, sleep: async () => {}, storage,
      ...deps,
      upload: async (blob, to) => { const id = await upload(blob, to); sent.push(to.name); return id; },
    });
    onRun?.(run);
    const outcome = await run.run();
    return { run, outcome, sent: sent.sort(), progress: run.progress };
  };
  /** The server refuses these files. */
  const refusing = (...names: string[]): Partial<Deps> => ({
    upload: async (blob, to) => {
      if (names.includes(to.name)) throw new UploadError('Server error', 500);
      return server.upload(blob, to);
    },
  });
  return { server, storage, importZips, refusing };
}

afterEach(() => { vi.useRealTimers(); });

describe('choosing an export again', () => {
  const photos = Array.from({ length: 20 }, (_, i) => photo(`IMG_${i}.jpg`));
  const oneDamaged = photos.map((p) => (p.name.endsWith('IMG_7.jpg') ? { ...p, flip: true } : p));

  it.each([
    ['under the same name', PART_1],
    ['as a second download', `${EXPORT}-1-001 (1).zip`],
  ])('uploads only the file that was damaged, from a good zip %s', async (_, name) => {
    const { server, importZips } = person();
    const first = await importZips({ [PART_1]: oneDamaged });
    expect(first.outcome).toBe('done');
    expect(first.progress.failures.map((f) => f.name)).toEqual(['IMG_7.jpg']);

    const second = await importZips({ [name]: photos });
    expect(second.sent).toEqual(['IMG_7.jpg']);
    expect(second.progress).toMatchObject({ resumed: 19, done: 20, failures: [] });
    // Everything is in now, and stays known.
    expect((await importZips({ [name]: photos })).sent).toEqual([]);
    expect(Object.keys(server.seen())).toHaveLength(20);
    expect(server.twice()).toEqual([]);
  });

  it('uploads only the file the server refused the first time', async () => {
    const { importZips, refusing } = person();
    await importZips({ [PART_1]: photos }, { deps: refusing('IMG_3.jpg') });
    expect((await importZips({ [PART_1]: photos })).sent).toEqual(['IMG_3.jpg']);
  });

  it('uploads only the part that was missing, with the other parts chosen next to it', async () => {
    const { importZips } = person();
    await importZips({ [PART_1]: [photo('a.jpg')], [PART_3]: [photo('c.jpg')] });
    const second = await importZips({ [PART_1]: [photo('a.jpg')], [PART_2]: [photo('b.jpg')], [PART_3]: [photo('c.jpg')] });
    expect(second.sent).toEqual(['b.jpg']);
    expect(second.progress.resumed).toBe(2);
  });

  it('uploads only what is left when a zip that is not from Takeout was chosen next to it the first time', async () => {
    const { importZips, refusing } = person();
    await importZips({ [PART_1]: photos, 'holiday.zip': [{ name: 'beach.jpg', data: 'sand' }] }, { deps: refusing('IMG_3.jpg') });
    expect((await importZips({ [PART_1]: photos })).sent).toEqual(['IMG_3.jpg']);
  });

  it('knows what is in dosya while several damaged zips are replaced one by one', async () => {
    const { server, importZips } = person();
    const good = { [PART_1]: [photo('a.jpg')], [PART_2]: [photo('b.jpg'), photo('b2.jpg')], [PART_3]: [photo('c.jpg'), photo('c2.jpg')] };
    await importZips({ ...good, [PART_2]: [photo('b.jpg'), photo('b2.jpg', { flip: true })], [PART_3]: [photo('c.jpg', { flip: true }), photo('c2.jpg')] });
    expect((await importZips({ [PART_2]: good[PART_2] })).sent).toEqual(['b2.jpg']);
    expect((await importZips(good)).sent).toEqual(['c.jpg']);
    expect(Object.values(server.seen()).map((v) => v.length)).toEqual([1, 1, 1, 1, 1]);
  });

  it('goes on where a stopped import was, whichever import follows it', async () => {
    const { importZips } = person();
    const full: Partial<Deps> = { upload: async (_b, to) => { if (to.name !== 'a.txt') throw new UploadError('Storage limit reached', 413); return 'file_a'; } };
    const work = { 'work.zip': [drive('a.txt'), drive('b.txt')] };
    expect((await importZips(work, { deps: full })).outcome).toBe('stopped');
    // Another export into the same folder gets all the way in between.
    expect((await importZips({ 'home.zip': [drive('home.txt')] })).outcome).toBe('done');
    expect((await importZips(work)).sent).toEqual(['b.txt']);
  });

  it('is not misled by a part with the same name in another folder or another workspace', async () => {
    const { importZips, refusing } = person();
    const zips = { [PART_1]: [drive('a.txt'), drive('b.txt')] };
    await importZips(zips, { deps: refusing('b.txt') });
    expect((await importZips(zips, { destFolderId: 'fld_other', deps: refusing('b.txt') })).sent).toEqual(['a.txt']);
    expect((await importZips(zips, { workspaceId: 'w2', deps: refusing('b.txt') })).sent).toEqual(['a.txt']);
    expect((await importZips(zips)).sent).toEqual(['b.txt']);
  });

  it('leaves out what another export has the same, and uploads what changed since', async () => {
    const { server, importZips, refusing } = person();
    const october = { [PART_1]: [drive('same.txt'), drive('plan.txt', { data: 'October' }), drive('late.txt')] };
    const november = { 'takeout-20261130T080000Z-1-001.zip': [drive('late.txt'), drive('plan.txt', { data: 'November' })], 'takeout-20261130T080000Z-2-001.zip': [drive('same.txt'), drive('new.txt')] };
    await importZips(october, { deps: refusing('late.txt') });
    expect((await importZips(november, { deps: refusing('new.txt') })).sent).toEqual(['late.txt', 'plan.txt']);
    expect(server.seen()['/Google Takeout/Drive/plan.txt']).toEqual(['October', 'November']);
    // October's plan is not what dosya has now, although it was imported once.
    expect((await importZips(october)).sent).toEqual(['plan.txt']);
  });

  it('uploads a changed file that failed the first time, although an older one of it came in', async () => {
    const { importZips, refusing } = person();
    const [ONE, TWO] = [1, 2].map((n) => `takeout-20261130T080000Z-${n}-001.zip`);
    const november = { [ONE]: [drive('plan.txt', { data: 'November' }), drive('late.txt'), drive('same.txt')], [TWO]: [drive('new.txt')] };
    await importZips({ [PART_1]: [drive('plan.txt', { data: 'October' }), drive('late.txt')] }, { deps: refusing('late.txt') });
    expect((await importZips({ [ONE]: november[ONE] }, { deps: refusing('plan.txt') })).sent).toEqual(['late.txt', 'same.txt']);
    // Nothing fails here, but November's plan is still to come.
    await importZips({ [TWO]: november[TWO] });
    expect((await importZips(november)).sent).toEqual(['plan.txt']);
  });
});

describe('after an import that brought everything in', () => {
  const ONE = { [PART_1]: [NOTE, photo('a.jpg'), drive('1.txt')] };
  const TWO = { [PART_2]: [drive('2.txt')] };
  const THREE = { [PART_3]: [drive('3.txt')] };

  it('the other parts can follow one at a time, or next to those that are in', async () => {
    const { server, importZips } = person();
    expect((await importZips(ONE)).sent).toEqual(['1.txt', 'a.jpg']);
    expect((await importZips(TWO)).sent).toEqual(['2.txt']);
    const all = await importZips({ ...ONE, ...TWO, ...THREE });
    expect(all.sent).toEqual(['3.txt']);
    expect(all.progress).toMatchObject({ resumed: 3, done: 4 });
    expect(server.twice()).toEqual([]);
  });

  it('the last part can be added, although nothing told that it was missing', async () => {
    const { server, importZips } = person();
    await importZips({ ...ONE, ...TWO });
    const all = await importZips({ ...ONE, ...TWO, ...THREE });
    expect(all.sent).toEqual(['3.txt']);
    // The page does not ask for the parts that are in when only the last one is chosen.
    expect((await importZips(THREE)).run.earlier.zips.sort()).toEqual([PART_1, PART_2, PART_3]);
    expect(server.twice()).toEqual([]);
  });

  it('the same export uploads nothing, and everything on request', async () => {
    const { server, importZips } = person();
    await importZips({ ...ONE, ...TWO });
    const same = await importZips({ ...ONE, ...TWO });
    expect(same).toMatchObject({ outcome: 'done', sent: [] });
    expect(same.run.earlier).toMatchObject({ files: 3, rest: { bytes: 0, photos: 0, driveFiles: 0 } });
    expect((await importZips({ ...ONE, ...TWO }, { again: true })).sent).toEqual(['1.txt', '2.txt', 'a.jpg']);
    expect(server.twice()).toHaveLength(3);
  });

  it('the next export uploads what is new in it and what has changed', async () => {
    const { server, importZips } = person();
    await importZips({ [PART_1]: [drive('same.txt'), drive('plan.txt', { data: 'October' })] });
    const november = { 'takeout-20261130T080000Z-1-001.zip': [drive('same.txt'), drive('plan.txt', { data: 'November' }), drive('new.txt')] };
    expect((await importZips(november)).sent).toEqual(['new.txt', 'plan.txt']);
    expect((await importZips(november)).sent).toEqual([]);
    expect(server.twice()).toEqual(['/Google Takeout/Drive/plan.txt']);
  });

  it('two tabs that imported a part each both count', async () => {
    const { server, importZips } = person();
    await Promise.all([importZips(ONE), importZips(TWO)]);
    expect((await importZips({ ...ONE, ...TWO, ...THREE })).sent).toEqual(['3.txt']);
    expect(server.twice()).toEqual([]);
  });

  it('another folder still gets its own copies', async () => {
    const { importZips } = person();
    await importZips(ONE);
    expect((await importZips(ONE, { destFolderId: 'fld_family' })).sent).toEqual(['1.txt', 'a.jpg']);
  });
});

describe('an album photo whose copy in the year folder was left out', () => {
  const ALBUM = [NOTE, photo('a.jpg'), photo('b.jpg')];
  const YEAR = [inYear('a.jpg'), inYear('b.jpg'), inYear('c.jpg'), inYear('c.jpg.json', { data: NOTE.data })];
  const REPLACED = { [`${EXPORT}-2-001 (1).zip`]: YEAR };

  async function imported() {
    const p = person();
    const first = await p.importZips({ [PART_1]: ALBUM, [PART_2]: YEAR.map((e) => (e.name.endsWith('c.jpg') ? { ...e, flip: true } : e)) });
    expect(first.sent).toEqual(['a.jpg', 'b.jpg']);
    expect(first.progress.failures.map((f) => f.name)).toEqual(['c.jpg']);
    return p;
  }

  it('is not stored a second time when only the zip with the year folder is chosen again', async () => {
    const { server, importZips } = await imported();
    const second = await importZips(REPLACED);
    expect(second.sent).toEqual(['c.jpg']);
    expect(second.progress).toMatchObject({ resumed: 2, done: 3 });
    expect(Object.keys(server.seen()).sort()).toEqual([
      '/Google Takeout/Google Photos/Photos from 2019/c.jpg', '/Google Takeout/Google Photos/Trip/a.jpg', '/Google Takeout/Google Photos/Trip/b.jpg',
    ]);
  });

  it.each([
    ['also a note whose photo is in another zip', [...YEAR, inYear('z.jpg.supplemental-metadata.json', { data: NOTE.data })]],
    ['no note at all', YEAR.filter((e) => !e.name.endsWith('.json'))],
  ])('is not stored a second time when that zip holds %s', async (_, zip) => {
    const { importZips } = await imported();
    expect((await importZips({ [PART_2]: zip })).sent).toEqual(['c.jpg']);
  });

  it('is stored in the other album as well, once a missing part tells that the folder is an album', async () => {
    const { server, importZips } = person();
    const inSummer = (name: string): FixtureEntry => ({ ...photo('a.jpg'), name: `Takeout/Google Photos/Summer 2019/${name}` });
    const parts = { [PART_1]: [NOTE, photo('a.jpg')], [PART_3]: [inSummer('a.jpg')] };
    // Without the album's own file, "Summer 2019" looks like the folder of a year.
    expect((await importZips(parts)).sent).toEqual(['a.jpg']);
    expect((await importZips({ ...parts, [PART_2]: [inSummer('metadata.json')] })).sent).toEqual(['a.jpg']);
    expect(Object.keys(server.seen()).sort()).toEqual(['/Google Takeout/Google Photos/Summer 2019/a.jpg', '/Google Takeout/Google Photos/Trip/a.jpg']);
  });

  it('is not stored a second time when an older record tells that it is in dosya', async () => {
    const { storage, importZips } = person();
    const parts = { [PART_1]: ALBUM, [PART_2]: YEAR.map((e) => (e.name.endsWith('c.jpg') ? { ...e, flip: true } : e)) };
    const [{ file }] = await open(parts);
    storage.setItem(resumeKey('w1', null), JSON.stringify([`${PART_1}|${file.size}|Takeout/Google Photos/Trip/a.jpg`]));
    expect((await importZips(parts)).sent).toEqual(['b.jpg']);
    expect((await importZips(REPLACED)).sent).toEqual(['c.jpg']);
  });

  it('is stored in both once albums are not to be stored once', async () => {
    const { importZips } = await imported();
    const second = await importZips({ [PART_1]: ALBUM, ...REPLACED }, { dedupeAlbums: false });
    expect(second.sent).toEqual(['a.jpg', 'b.jpg', 'c.jpg']);
    expect(second.progress.resumed).toBe(2);
  });

  it('comes in from the year folder when the album is not in dosya any more, or on request', async () => {
    const { server, importZips } = await imported();
    server.trash('Google Takeout/Google Photos');
    expect((await importZips(REPLACED)).sent).toEqual(['a.jpg', 'b.jpg', 'c.jpg']);
    expect((await (await imported()).importZips(REPLACED, { again: true })).sent).toEqual(['a.jpg', 'b.jpg', 'c.jpg']);
  });
});

describe('an album photo whose copy in the year folder is in a part chosen later', () => {
  const ALBUM = { [PART_1]: [NOTE, photo('a.jpg'), photo('IMG_1.MP')] };
  const YEAR = { [PART_2]: [inYear('a.jpg'), inYear('a.jpg.json', { data: NOTE.data }), inYear('IMG_1.MP'), inYear('c.jpg')] };
  const inAlbum = ['/Google Takeout/Google Photos/Trip/IMG_1.MP', '/Google Takeout/Google Photos/Trip/a.jpg'];

  it.each([
    ['alone', YEAR],
    ['alone, without the notes', { [PART_2]: YEAR[PART_2].filter((e) => !e.name.endsWith('.json')) }],
    ['next to the first one', { ...ALBUM, ...YEAR }],
  ])('is stored once, in the album: %s', async (_, later) => {
    const { server, importZips } = person();
    expect((await importZips(ALBUM)).sent).toEqual(['IMG_1.MP', 'a.jpg']);
    expect((await importZips(later)).sent).toEqual(['c.jpg']);
    expect(Object.keys(server.seen()).sort()).toEqual(['/Google Takeout/Google Photos/Photos from 2019/c.jpg', ...inAlbum]);
  });

  it('is stored once as well when the zip with the album held no note that tells it is one', async () => {
    const { server, importZips } = person();
    const clip = { name: 'Takeout/Google Photos/Trip/clip.mp4', data: 'four gigabytes' };
    expect((await importZips({ [PART_1]: [clip] })).sent).toEqual(['clip.mp4']);
    const year = [{ ...clip, name: 'Takeout/Google Photos/Photos from 2019/clip.mp4' }, inYear('clip.mp4.json', { data: NOTE.data }), inYear('c.jpg')];
    expect((await importZips({ [PART_2]: year })).sent).toEqual(['c.jpg']);
    expect(Object.keys(server.seen())).toEqual(['/Google Takeout/Google Photos/Trip/clip.mp4', '/Google Takeout/Google Photos/Photos from 2019/c.jpg']);
  });

  it('is not looked for among folders that nothing tells are of Google Photos', async () => {
    const { importZips } = person();
    const pictures = (dir: string) => [{ name: `Pictures/${dir}/a.jpg`, data: 'pixels' }, { name: `${dir}.txt`, data: dir }];
    await importZips({ 'pictures-1.zip': pictures('Best of') });
    expect((await importZips({ 'pictures-2.zip': pictures('Summer 2019') })).sent).toEqual(['Summer 2019.txt', 'a.jpg']);
  });

  it('does not keep out another photo that has the same name, nor the same picture in Drive', async () => {
    const { importZips } = person();
    await importZips(ALBUM);
    const later = { [PART_2]: [inYear('a.jpg', { data: 'another a.jpg' }), { ...photo('a.jpg'), name: 'Takeout/Drive/Summer 2019/a.jpg' }] };
    expect((await importZips(later)).sent).toEqual(['a.jpg', 'a.jpg']);
  });

  it('comes in as well once albums are not to be stored once', async () => {
    const { importZips } = person();
    await importZips(ALBUM, { dedupeAlbums: false });
    expect((await importZips(YEAR, { dedupeAlbums: false })).sent).toEqual(['IMG_1.MP', 'a.jpg', 'c.jpg']);
  });
});

describe('a photo that came in from the year folder first and with an album later', () => {
  it('comes in again once both folders have gone, one after the other', async () => {
    const { server, importZips, refusing } = person();
    const failing = { deps: refusing('late.txt') };
    const YEAR = [inYear('a.jpg'), inYear('a.jpg.json', { data: NOTE.data }), drive('late.txt')];
    expect((await importZips({ [PART_1]: YEAR }, failing)).sent).toEqual(['a.jpg']);
    server.trash('Google Takeout');
    // Only the album this time, so that nothing asks about the folder that went.
    expect((await importZips({ [PART_2]: [NOTE, photo('a.jpg')], [PART_3]: [inYear('a.jpg'), inYear('b.jpg')] }, failing)).sent).toEqual(['a.jpg', 'b.jpg']);
    server.trash('Google Takeout');
    expect((await importZips({ [PART_1]: YEAR })).sent).toEqual(['a.jpg', 'late.txt']);
  });
});

describe('files that are no longer in dosya', () => {
  const zips = { [PART_1]: [NOTE, photo('a.jpg'), photo('b.jpg'), drive('c.txt'), drive('d.txt')] };

  async function imported() {
    const p = person();
    await p.importZips(zips, { deps: p.refusing('b.jpg') });
    expect(Object.keys(p.server.seen())).toHaveLength(3);
    return p;
  }
  const everything = ['a.jpg', 'b.jpg', 'c.txt', 'd.txt'];

  it.each(['trash', 'purge'] as const)('come in again after the imported folder went (%s)', async (how) => {
    const { server, importZips } = await imported();
    server[how]('Google Takeout');
    const again = await importZips(zips);
    expect(again.sent).toEqual(everything);
    expect(again.progress).toMatchObject({ resumed: 0, done: 4 });
    expect(Object.keys(server.seen())).toHaveLength(4);
    // The page is to miss the other parts again, too: what they brought in went as well.
    expect(again.run.earlier).toMatchObject({ files: 0, zips: [] });
  });

  it('come in again after the folders inside it went, though it is still there', async () => {
    const { server, importZips } = await imported();
    server.trash('Google Takeout/Google Photos');
    server.trash('Google Takeout/Drive');
    expect((await importZips(zips)).sent).toEqual(everything);
  });

  it('come in again when they were in the one folder that went, and only they', async () => {
    const { server, importZips } = await imported();
    server.trash('Google Takeout/Google Photos');
    const again = await importZips(zips);
    expect(again.sent).toEqual(['a.jpg', 'b.jpg']);
    expect(again.progress.resumed).toBe(2);
  });

  it('are not mistaken for files in a folder that was renamed', async () => {
    const { server, importZips } = await imported();
    server.rename('Google Takeout', 'From Google');
    expect((await importZips(zips)).sent).toEqual(['b.jpg']);
  });

  it('are not mistaken for files in a folder that was moved out of the one that went', async () => {
    const { server, importZips } = await imported();
    const moved = server.idOf('Google Takeout/Google Photos');
    server.move('Google Takeout/Google Photos', null);
    server.trash('Google Takeout');
    const { run } = await importZips({ [PART_1]: [NOTE, photo('a.jpg')] });
    expect(await run.openFolder()).toBe(moved);
    // The folder with the rest has gone, so the page may miss the other parts again.
    expect(run.earlier).toMatchObject({ files: 1, zips: [] });
    expect((await importZips(zips)).sent).toEqual(['b.jpg', 'c.txt', 'd.txt']);
  });

  it('come in again when they went into the folder made after the first one was renamed, and that one went', async () => {
    const { server, importZips, refusing } = person();
    await importZips(zips, { deps: refusing('b.jpg', 'd.txt') });
    server.rename('Google Takeout', 'From Google');
    expect((await importZips(zips, { deps: refusing('d.txt') })).sent).toEqual(['b.jpg']);
    server.trash('Google Takeout');
    // The ones in the renamed folder are still there.
    expect((await importZips(zips)).sent).toEqual(['b.jpg', 'd.txt']);
  });

  it('are what is opened when nothing else came in, without an empty folder next to them', async () => {
    const { server, importZips } = await imported();
    server.rename('Google Takeout', 'From Google');
    const ensureFolder = vi.fn(server.ensureFolder);
    const { run, sent } = await importZips({ [PART_1]: zips[PART_1].filter((e) => !e.name.endsWith('b.jpg')) }, { deps: { ensureFolder } });
    expect(sent).toEqual([]);
    expect(await run.openFolder()).toBe(server.idOf('From Google'));
    expect(ensureFolder).not.toHaveBeenCalled();
  });

  it.each([
    ['in the zip', { [PART_1]: zips[PART_1].map((e) => (e.name.endsWith('b.jpg') ? { ...e, flip: true } : e)) }, false],
    ['at the server', zips, true],
  ])('are what is opened as well when the only file that was left fails again %s', async (_, chosen, refused) => {
    const { server, importZips, refusing } = await imported();
    server.rename('Google Takeout', 'From Google');
    const ensureFolder = vi.fn(server.ensureFolder);
    const { run, sent, progress } = await importZips(chosen, { deps: { ...(refused ? refusing('b.jpg') : {}), ensureFolder } });
    expect(sent).toEqual([]);
    expect(progress.failures.map((f) => f.name)).toEqual(['b.jpg']);
    ensureFolder.mockClear();
    expect(await run.openFolder()).toBe(server.idOf('From Google'));
    expect(ensureFolder).not.toHaveBeenCalled();
  });

  it('are what is opened, and not the folder of another export that was renamed in between', async () => {
    const { server, importZips } = person();
    const [october, november] = [{ [PART_1]: [drive('a.txt'), drive('b.txt')] }, { 'takeout-20261130T080000Z-1-001.zip': [NOTE, photo('a.jpg'), drive('a.txt')] }];
    await importZips(october);
    server.rename('Google Takeout', 'October');
    await importZips(november);
    const opened = async (zips: Record<string, FixtureEntry[]>) => (await importZips(zips)).run.openFolder();
    expect(await opened({ photos: [NOTE, photo('a.jpg')] })).toBe(server.idOf('Google Takeout'));
    expect(await opened(october)).toBe(server.idOf('October'));
    // Each folder counts for the files that are in it, also when one of the two goes.
    server.trash('October');
    expect((await importZips({ ...october, ...november })).sent).toEqual(['a.txt', 'b.txt']);
  });

  it('are found missing by the import after the next one as well', async () => {
    const p = await imported();
    p.server.trash('Google Takeout');
    await p.importZips(zips, { deps: p.refusing('d.txt') });
    p.server.trash('Google Takeout');
    expect((await p.importZips(zips)).sent).toEqual(everything);
  });

  it('come in again whichever zip is chosen first after the folder went', async () => {
    const { server, importZips, refusing } = person();
    const parts = { [PART_1]: [drive('a.txt'), drive('b.txt')], [PART_2]: [drive('c.txt'), drive('d.txt')] };
    await importZips(parts, { deps: refusing('b.txt', 'd.txt') });
    server.trash('Google Takeout');
    // The folder is made anew for part 2. What part 1 brought in is not in that one.
    expect((await importZips({ [PART_2]: parts[PART_2] })).sent).toEqual(['c.txt', 'd.txt']);
    expect((await importZips({ [PART_1]: parts[PART_1] })).sent).toEqual(['a.txt', 'b.txt']);
  });

  it('come in again when the folder went during a pause', async () => {
    const { server, importZips } = person();
    const session = newSession();
    let run!: TakeoutRun;
    const paused = await importZips(zips, { session, onRun: (r) => { run = r; }, deps: { upload: async (blob, to) => { run.pause(); return server.upload(blob, to); } } });
    expect(paused.outcome).toBe('paused');
    server.trash('Google Takeout');
    const rest = await importZips(zips, { session });
    expect(rest.sent).toEqual(everything);
    expect(rest.progress).toMatchObject({ resumed: 0, done: 4 });
  });

  it.each([
    ['answers no', async () => false],
    ['fails', async () => { throw new Error('offline'); }],
  ])('are left out, and counted, when the question %s', async (_, folderGone) => {
    const { server, importZips } = await imported();
    server.trash('Google Takeout');
    const again = await importZips(zips, { deps: { folderGone } });
    expect(again.sent).toEqual(['b.jpg']);
    expect(again.progress.resumed).toBe(3);
  });

  it('are left out as well when the server did not say which folder they went into', async () => {
    const { server, importZips, refusing } = person();
    const album = { [PART_1]: [NOTE, photo('a.jpg'), photo('b.jpg')] };
    const ensureFolder: Deps['ensureFolder'] = async (path, parent) => {
      if (!path.endsWith('Trip')) throw new Error('offline');
      return server.ensureFolder(path, parent);
    };
    expect(await importZips(album, { deps: { ...refusing('b.jpg'), ensureFolder } })).toMatchObject({ outcome: 'done', sent: ['a.jpg'] });
    expect((await importZips(album)).sent).toEqual(['b.jpg']);
  });

  it('asks nothing when nothing would be left out', async () => {
    const folderGone = vi.fn(async () => false);
    await person().importZips(zips, { deps: { folderGone } });
    expect(folderGone).not.toHaveBeenCalled();
  });
});

describe('an import that brought nothing in', () => {
  it('makes no folder and opens none', async () => {
    const { server, importZips } = person();
    const ensureFolder = vi.fn(server.ensureFolder);
    const { run, outcome } = await importZips({ [PART_1]: [drive('a.txt', { flip: true })] }, { deps: { ensureFolder } });
    expect(outcome).toBe('done');
    expect(await run.openFolder()).toBeNull();
    expect(ensureFolder).not.toHaveBeenCalled();
  });

  it('does not open the folder of an import of other files', async () => {
    const { importZips } = person();
    await importZips({ 'other.zip': [drive('other.txt')] });
    expect(await (await importZips({ [PART_1]: [drive('a.txt', { flip: true })] })).run.openFolder()).toBeNull();
  });
});

describe('importing files again on request', () => {
  const zips = { [PART_1]: [drive('a.txt'), drive('b.txt'), drive('c.txt')] };

  it('uploads the ones an earlier import brought in as well', async () => {
    const { server, importZips, refusing } = person();
    await importZips(zips, { deps: refusing('b.txt') });
    const again = await importZips(zips, { again: true });
    expect(again.sent).toEqual(['a.txt', 'b.txt', 'c.txt']);
    expect(again.progress).toMatchObject({ resumed: 0, done: 3 });
    expect(server.seen()['/Google Takeout/Drive/a.txt']).toHaveLength(2);
  });

  it('does not start over when it is paused on the way', async () => {
    const { importZips, refusing } = person();
    await importZips(zips, { deps: refusing('b.txt') });
    const session = newSession();
    const full: Partial<Deps> = { upload: async (_b, to) => { if (to.name !== 'a.txt') throw new UploadError('Storage limit reached', 413); return 'file_a'; } };
    expect((await importZips(zips, { again: true, session, deps: full })).outcome).toBe('stopped');
    const rest = await importZips(zips, { again: true, session });
    expect(rest.sent).toEqual(['b.txt', 'c.txt']);
    expect(rest.progress).toMatchObject({ resumed: 0, done: 3 });
  });

  it.each<[string, (run: () => TakeoutRun) => Partial<Deps>]>([
    ['is paused', (run) => ({ sleep: async () => {}, readEntry: async (...args) => { run().pause(); return entryBlob(...args); } })],
    ['stops because the workspace is full', () => ({ upload: async () => { throw new UploadError('Storage limit reached', 413); } })],
    ['cannot read the zip any more', () => ({ readEntry: async () => { throw new ZipError('unreadable'); } })],
  ])('leaves every file known that is in dosya when it %s and the tab is closed', async (_, deps) => {
    const twelve = { [PART_1]: Array.from({ length: 12 }, (_, i) => drive(`${i}.txt`)) };
    const { importZips } = person();
    await importZips(twelve);
    let run!: TakeoutRun;
    const again = await importZips(twelve, { again: true, onRun: (r) => { run = r; }, deps: deps(() => run) });
    expect(again.outcome).not.toBe('done');
    expect(again.sent.length).toBeLessThan(12);
    const next = await importZips(twelve);
    expect(next.sent).toEqual([]);
    expect(next.run.earlier.files).toBe(12);
  });
});

describe('a pause and a Continue', () => {
  it('are one import: what came in before the pause was not brought in by an earlier one', async () => {
    const note = (name: string) => photo(`${name}.json`, { data: NOTE.data });
    const zips = { [PART_1]: ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg', 'e.jpg'].flatMap((name) => [photo(name), note(name)]) };
    const { importZips } = person();
    const session = newSession();
    const paused = await importZips(zips, { session, onRun: (run) => run.pause() });
    expect(paused).toMatchObject({ outcome: 'paused', sent: [] });
    let run!: TakeoutRun;
    const first = await importZips(zips, { session, onRun: (r) => { run = r; }, deps: { sleep: async () => {}, postMeta: async () => {}, readEntry: async (file, entry) => { if (entry.name.endsWith('b.jpg')) run.pause(); return entryBlob(file, entry); } } });
    expect(first.outcome).toBe('paused');
    expect(first.sent.length).toBeGreaterThan(0);
    const second = await importZips(zips, { session });
    expect(first.sent.length + second.sent.length).toBe(5);
    expect(second.progress).toMatchObject({ resumed: 0, done: 5, datesApplied: 5 });
  });
});

describe('records from before', () => {
  const zips = (name: string) => ({ [name]: [drive('a.txt'), drive('b.txt')] });
  const SECOND_DOWNLOAD = `${EXPORT}-1-001 (1).zip`;

  it.each([
    ['its size', (file: File) => `${PART_1}|${file.size}|Takeout/Drive/a.txt`],
    ['the size and CRC of the file', (_: File, key: string) => `${PART_1}|${key}`],
  ])('still count when they name the zip with %s, also for a second download of it', async (_, line) => {
    for (const name of [PART_1, SECOND_DOWNLOAD]) {
      const { storage, importZips } = person();
      const [archive] = await open(zips(name));
      const { key } = buildPlan([archive]).items.find((i) => i.name === 'a.txt')!;
      storage.setItem(resumeKey('w1', null), JSON.stringify([line(archive.file, key), `${PART_2}|123|Takeout/Drive/other.txt`]));
      const r = await importZips(zips(name));
      expect(r.sent).toEqual(['b.txt']);
      expect(r.progress).toMatchObject({ resumed: 1, done: 2 });
      expect((await importZips(zips(name))).sent).toEqual([]);
    }
  });

  it('hold on to what they say about zips that were not chosen this time', async () => {
    const { storage, importZips } = person();
    const [part1] = await open(zips(PART_1));
    const [part2] = await open({ [PART_2]: [drive('c.txt'), drive('d.txt')] });
    storage.setItem(resumeKey('w1', null), JSON.stringify([
      `${PART_1}|${part1.file.size}|Takeout/Drive/a.txt`, `${PART_2}|${part2.file.size}|Takeout/Drive/c.txt`,
    ]));
    expect((await importZips(zips(PART_1))).sent).toEqual(['b.txt']);
    expect((await importZips({ [PART_2]: [drive('c.txt'), drive('d.txt')] })).sent).toEqual(['d.txt']);
  });

  it('do not hide that the imported folder went later on', async () => {
    const { server, storage, importZips, refusing } = person();
    const [{ file }] = await open(zips(PART_1));
    storage.setItem(resumeKey('w1', null), JSON.stringify([`${PART_1}|${file.size}|Takeout/Drive/a.txt`]));
    const more = { [PART_1]: [...zips(PART_1)[PART_1]], [PART_2]: [drive('c.txt'), drive('d.txt')] };
    expect((await importZips(more, { deps: refusing('d.txt') })).sent).toEqual(['b.txt', 'c.txt']);
    server.trash('Google Takeout');
    expect((await importZips(more)).sent).toEqual(['a.txt', 'b.txt', 'c.txt', 'd.txt']);
  });

  it.each(['', 'null', '7', '"text"', '{', '{}', '{"at":"x","done":7}', '[1,null,{"a":1}]', `{"at":${Date.now()},"done":["x"],"zips":{},"exports":3,"roots":[1]}`])(
    'that make no sense are no record: %s', async (text) => {
      const { storage, importZips } = person();
      storage.setItem(resumeKey('w1', null), text);
      expect((await importZips(zips(PART_1))).sent).toEqual(['a.txt', 'b.txt']);
    },
  );

  it(`stop counting ${KEEP_DAYS} days after the last import`, async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { importZips, refusing } = person();
    const start = Date.now();
    const days = (n: number) => vi.setSystemTime(start + n * 24 * 60 * 60 * 1000);
    await importZips(zips(PART_1), { deps: refusing('b.txt') });
    days(KEEP_DAYS - 1);
    expect((await importZips(zips(PART_1), { deps: refusing('b.txt') })).sent).toEqual([]);
    days(2 * KEEP_DAYS - 2);
    expect((await importZips(zips(PART_1), { deps: refusing('b.txt') })).sent).toEqual([]);
    days(3 * KEEP_DAYS);
    expect((await importZips(zips(PART_1))).sent).toEqual(['a.txt', 'b.txt']);
  });
});

describe('the browser\'s storage', () => {
  const zips = { [PART_1]: [drive('a.txt'), drive('b.txt')] };

  it.each([
    ['is full', { ...memoryStorage(), setItem: () => { throw new DOMException('full', 'QuotaExceededError'); } }],
    ['is blocked', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); } }],
  ])('never stops an import when it %s', async (_, storage) => {
    const { importZips, refusing } = person(dosya(), storage);
    expect(await importZips(zips, { deps: refusing('b.txt') })).toMatchObject({ outcome: 'done', sent: ['a.txt'] });
    expect(await importZips(zips)).toMatchObject({ outcome: 'done', sent: ['a.txt', 'b.txt'] });
  });

  it('keeps what two tabs import into one folder at the same time', async () => {
    const { importZips, refusing } = person();
    let bothUnderWay!: () => void;
    const met = new Promise<void>((r) => { bothUnderWay = r; });
    let waiting = 0;
    const together = { readEntry: async (...args: Parameters<typeof entryBlob>) => { if (++waiting === 2) bothUnderWay(); await met; return entryBlob(...args); } };
    await Promise.all([
      importZips({ 'one.zip': [drive('1.txt'), drive('x.txt')] }, { deps: { ...refusing('x.txt'), ...together } }),
      importZips({ 'two.zip': [drive('2.txt'), drive('y.txt')] }, { deps: { ...refusing('y.txt'), ...together } }),
    ]);
    expect((await importZips({ 'one.zip': [drive('1.txt'), drive('x.txt')] })).sent).toEqual(['x.txt']);
    expect((await importZips({ 'two.zip': [drive('2.txt'), drive('y.txt')] })).sent).toEqual(['y.txt']);
  });

  const OLDER = 'takeout-20261001T080000Z-1-001.zip';
  const older = { [OLDER]: [drive('plan.txt', { data: 'the older one' }), drive('old.txt')] };
  const newer = { [PART_1]: [drive('plan.txt', { data: 'the newer one' }), drive('new.txt')] };

  it('brings in both files that two exports have in the same place, and each of them once', async () => {
    const { server, importZips } = person();
    expect((await importZips({ ...older, ...newer })).sent).toEqual(['new.txt', 'old.txt', 'plan (2026-10-01).txt', 'plan.txt']);
    expect(server.seen()).toMatchObject({
      '/Google Takeout/Drive/plan.txt': ['the newer one'], '/Google Takeout/Drive/plan (2026-10-01).txt': ['the older one'],
    });
    // Whichever of the zips are chosen again, and in whatever order.
    for (const zips of [{ ...newer, ...older }, older, newer, { ...older, ...newer }]) expect((await importZips(zips)).sent).toEqual([]);
    expect(server.twice()).toEqual([]);
  });

  it('keeps both when a third export is chosen with them later', async () => {
    const { server, importZips } = person();
    await importZips({ ...older, ...newer });
    const third = { 'takeout-20261201T080000Z-1-001.zip': [drive('plan.txt', { data: 'the newest one' })] };
    const all = { ...older, ...newer, ...third };
    expect((await importZips(all)).sent).toEqual(['plan.txt']);
    // The one before it is a version of the file now, or comes in beside it: never neither.
    await importZips(all);
    expect(Object.values(server.seen()).flat()).toEqual(expect.arrayContaining(['the older one', 'the newer one', 'the newest one']));
    expect((await importZips(all)).sent).toEqual([]);
  });

  it('has room for an export of 50,000 photos that are all in an album as well', async () => {
    const storage = memoryStorage();
    const file = (name: string, i: number) => ({ name: `Takeout/Google Photos/${name}`, isDir: false, size: 2_000_000 + i, storedSize: 1, method: 0, localHeaderOffset: 0, crc32: i * 40_503, encrypted: false, mtime: null });
    const entries = Array.from({ length: 50_001 }, (_, i) => `IMG_20190714_${100_000 + i}.jpg`)
      .flatMap((name, i) => [file(`Album ${String.fromCharCode(65 + (i % 25))}/${name}`, i), file(`Photos from ${2000 + (i % 25)}/${name}`, i)]);
    // One photo with its note, which makes this the Photos tree.
    const archives = [{ file: { name: PART_1, size: 9 } as File, entries: [...entries, file('Trip/a.jpg', 60_000), file('Trip/a.jpg.json', 60_001)] }];
    const deps: Deps = {
      readEntry: async () => new Blob(), ensureFolder: async (path) => path, postMeta: async () => {}, sleep: async () => {}, storage,
      upload: async (_b, to) => { if (to.name.endsWith('_100007.jpg')) throw new UploadError('Server error', 500); return 'file'; },
    };
    const plan = buildPlan(archives);
    expect(plan).toMatchObject({ photos: 50_002, duplicatesSkipped: 50_001 });
    const opts = { workspaceId: 'w1', destFolderId: null, applyDates: false };
    expect(await new TakeoutRun(archives, plan, opts, deps).run()).toBe('done');
    // Safari has the least room, 2.5 million characters for everything the app keeps, and this stays there for months.
    expect(storage.m.get(resumeKey('w1', null))!.length).toBeLessThan(800_000);
    expect(new TakeoutRun(archives, plan, opts, deps).progress).toMatchObject({ resumed: 50_001, done: 50_001 });
  }, 60_000);
});
