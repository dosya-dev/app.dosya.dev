/**
 * Which files of an export are in dosya already. Choosing the zips again, to
 * go on after a closed tab or to add one that was missing or damaged, uploads
 * the rest and leaves these out.
 *
 * One record per workspace and destination, in the browser's localStorage. For
 * every path it holds which bytes went there, as short ids: 50,000 names would
 * not fit. The zip is no part of it, because a browser calls a second download
 * "... (1).zip", and another export has the same files in other zips.
 *
 * It must never cost anybody a file. A file counts only while the folder it
 * went into is still there, and the page says how many are left out and imports
 * them again on request.
 *
 * It stays when an import got everything in: no zip says that it was the last
 * one, and the next export has most of these files again. It goes when nobody
 * has come back to it for KEEP_DAYS.
 */
import { parsePartName, photoKey, plainName, type Archive, type PlanItem } from './plan';
import type { ZipEntry } from './zip';

export type RecordStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Time to wait for the next export, or for somebody to come back to a paused import. */
export const KEEP_DAYS = 90;
const KEEP_MS = KEEP_DAYS * 24 * 60 * 60 * 1000;

const PREFIX = 'dosya.takeout.done.';

export function resumeKey(workspaceId: string, destFolderId: string | null) {
  return `${PREFIX}${workspaceId}.${destFolderId ?? 'root'}`;
}

/** Characters in an id. Each holds 15 bits and is one that JSON leaves as it is: the browser has little room, and the record keeps it for months. */
const PATH_ID = 4;
const BYTES_ID = 3;
const pack = (...bits: number[]) => String.fromCharCode(...bits.map((n) => 0x4000 + (n & 0x7fff)));

/**
 * 60 bits of a path in the export (cyrb53). Two paths out of 100,000 share one
 * in one export out of 200 million. Not the path in dosya: for a zip that is
 * not from Takeout, that one depends on what is chosen with it.
 */
function pathId(path: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < path.length; i++) {
    const c = path.charCodeAt(i);
    a = Math.imul(a ^ c, 0x9e3779b1);
    b = Math.imul(b ^ c, 0x5f356495);
  }
  a = Math.imul(a ^ (a >>> 16), 0x85ebca6b) ^ Math.imul(b ^ (b >>> 13), 0xc2b2ae35);
  b = Math.imul(b ^ (b >>> 16), 0x85ebca6b) ^ Math.imul(a ^ (a >>> 13), 0xc2b2ae35);
  return pack(a, a >>> 15, b, b >>> 15);
}

/** The CRC and size the zip gives, in 32 bits: another one of either is another id. */
function bytesId({ crc32, size }: ZipEntry): string {
  const n = crc32 ^ Math.imul(size, 0x9e3779b1);
  return pack(n, n >>> 15, n >>> 30);
}

/** "Google Takeout/Drive" for everything in it. People delete an import whole, or one product of it. */
export const productFolder = (dir: string) => dir.split('/', 2).join('/');

/**
 * A photo in an album, by what its copy in the year folder has in common with
 * it. That copy can be in a zip that is chosen later, and on its own nothing
 * tells there that the photo is in dosya. `known` is whether the zips with the
 * album told that it is one. No path begins like this.
 */
const inAlbumId = (item: PlanItem, known: boolean) => pathId(`//${known ? '' : '?/'}${productFolder(item.dir)}/${photoKey(item)}`);

/** A file that came in under another name, because a newer export has other bytes at its path. No path begins like this either. */
const besideId = ({ entry }: PlanItem) => pathId(`//=/${entry.name}/${entry.size}/${entry.crc32}`);

/** What goes on record once an item is in. */
function idsOf(item: PlanItem): string[] {
  const own = item.beside ? besideId(item) : pathId(item.entry.name);
  return item.inAlbum ? [own, inAlbumId(item, !!item.inPhotos)] : [own];
}

/** Any of these on record means that an item is in. Folders of somebody's own pictures are no albums, so one side has to know. */
function idsToLookFor(item: PlanItem): string[] {
  // Which export is the newest depends on the zips that are chosen, so it may have come in either way.
  const ids = [pathId(item.entry.name), besideId(item)];
  if (item.albumWins) ids.push(inAlbumId(item, true));
  if (item.albumWins && item.inPhotos) ids.push(inAlbumId(item, false));
  return ids;
}

/** The export a zip belongs to. A zip that is not from Takeout stands for itself. */
const exportOf = (zip: string) => parsePartName(zip)?.exportId ?? plainName(zip);

interface Stored { at: number; done: Record<string, string>; roots: Record<string, string>; zips: string[]; exports: string[]; old: string[] }

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s) => typeof s === 'string') : []);
const texts = (v: object | undefined) => Object.fromEntries(Object.entries(v ?? {}).filter(([, s]) => typeof s === 'string'));

function parse(raw: string | null): Stored | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<Stored> | string[] | null;
    // From before records looked like this: a line per file, with its zip's name in front.
    if (Array.isArray(v)) return { at: Date.now(), done: {}, roots: {}, zips: [], exports: [], old: strings(v) };
    if (!v || typeof v.at !== 'number' || v.at + KEEP_MS < Date.now()) return null;
    return { at: v.at, done: texts(v.done), roots: texts(v.roots), zips: strings(v.zips), exports: strings(v.exports), old: strings(v.old) };
  } catch {
    return null;
  }
}

export class ImportRecord {
  /** What went into each product's folder, by the folder's id: path -> the bytes. '' is for a folder whose id is not known. */
  private readonly done = new Map<string, Map<string, string>>();
  /** The Google Takeout folder around each of those, by the same id. There are several once people rename or move one and import again. */
  private readonly roots = new Map<string, string>();
  /** Zips an import has got to the end of. */
  private readonly finished = new Set<string>();
  /** Exports an import has started with, also when it did not get far. */
  private readonly exports = new Set<string>();
  /** Lines of older records that no chosen file has claimed yet. */
  private readonly old = new Set<string>();
  /** The stored text as this record last read or wrote it. */
  private known: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly storage: RecordStorage | null | undefined, private readonly key: string) {
    this.read();
  }

  get zips(): string[] { return [...this.finished]; }

  /** The Google Takeout folder most of these items are in, or a folder that was in it before it went. Undefined when none of them came in. */
  placeOf(items: PlanItem[]): string | undefined {
    const files = new Map<string, number>();
    for (const item of items) {
      for (const folder of this.foldersOf(item)) {
        const place = this.roots.get(folder) ?? folder;
        if (place) files.set(place, (files.get(place) ?? 0) + 1);
      }
    }
    return [...files].sort((a, b) => b[1] - a[1])[0]?.[0];
  }

  has(item: PlanItem): boolean { return this.foldersOf(item).length > 0; }

  /** Whether an import of one of these zips, or of another part of the same export, has started here. */
  knowsExportOf(zips: string[]): boolean { return zips.some((zip) => this.exports.has(exportOf(zip))); }

  /** `folder` is the id of the item's product folder and `root` that of the Google Takeout folder around it, or '' for one that is not known. */
  add(item: PlanItem, folder: string, root = '') {
    for (const id of idsOf(item)) {
      this.drop(id);
      this.put(folder, id, bytesId(item.entry));
    }
    // Files whose folder is not known are in the first Google Takeout folder all the same.
    if (root && !this.roots.has('')) this.roots.set('', root);
    if (root) this.roots.set(folder, root);
    // An import finishes several files a second; storage gets them together.
    this.timer ??= setTimeout(() => this.save(), 2_000);
  }

  /**
   * Older records count: one names a file by zip name, zip size and path, one
   * by zip name, path, size and CRC. What they say about these items moves
   * into this one, which also takes a tenth of the room.
   */
  carryOver(items: PlanItem[], archives: Archive[]) {
    if (this.old.size === 0) return;
    for (const item of items) {
      const { name, size } = archives[item.archive].file;
      const zip = plainName(name);
      const first = this.old.delete(`${zip}|${size}|${item.entry.name}`);
      if (!this.old.delete(`${zip}|${item.key}`) && !first) continue;
      this.exports.add(exportOf(zip));
      for (const id of idsOf(item)) if (!this.knows(id)) this.put('', id, bytesId(item.entry));
    }
  }

  /**
   * Asks about the folders these items went into. One that has been deleted
   * since is forgotten with everything in it, also what came from zips that
   * are not chosen now: none of it is in dosya any more. Returns the items
   * that are in no folder now, and null when no folder is gone. `gone` says no
   * when it cannot tell.
   */
  async dropDeleted(items: PlanItem[], gone: (folderId: string) => Promise<boolean>): Promise<PlanItem[] | null> {
    const here = items.filter((item) => this.has(item));
    if (here.length === 0) return null;
    const folders = new Set(here.flatMap((item) => this.foldersOf(item)));
    const deleted = new Set<string | undefined>();
    await Promise.all([...new Set([...folders].flatMap((folder) => [folder, this.roots.get(folder)]))].map(async (id) => {
      if (id && await gone(id).catch(() => false)) deleted.add(id);
    }));
    if (deleted.size === 0) return null;
    for (const folder of this.done.keys()) if (deleted.has(folder || this.roots.get(folder))) this.done.delete(folder);
    // One that was moved out before the folder around it went is still there.
    for (const [folder, root] of this.roots) if (deleted.has(root)) this.roots.delete(folder);
    // Not all that these zips brought in is there now, so the page may miss them again.
    this.finished.clear();
    return here.filter((item) => !this.has(item));
  }

  /** An import of these zips starts. */
  begin(zips: string[]) { for (const zip of zips) this.exports.add(exportOf(zip)); }

  /** An import got to the end of these zips. The page does not miss them any more. */
  finish(zips: string[]) {
    for (const zip of zips) this.finished.add(plainName(zip));
    this.save();
  }

  save() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.read();
    const text = JSON.stringify({
      at: Date.now(),
      done: Object.fromEntries([...this.done].map(([folder, files]) => [folder, [...files].map(([path, bytes]) => path + bytes).join('')])),
      roots: Object.fromEntries(this.roots), zips: this.zips, exports: [...this.exports],
      ...(this.old.size > 0 ? { old: [...this.old] } : {}),
    });
    try {
      this.storage?.setItem(this.key, text);
      this.known = text;
    } catch { /* full or blocked: the import goes on, only a later one cannot know */ }
  }

  /** The folders an item is in: the one it went into, and the one with the same photo in an album. */
  private foldersOf(item: PlanItem): string[] {
    const folders: string[] = [];
    if (this.done.size === 0) return folders;
    const bytes = bytesId(item.entry);
    const ids = idsToLookFor(item);
    for (const [folder, files] of this.done) if (ids.some((id) => files.get(id) === bytes)) folders.push(folder);
    return folders;
  }

  private knows(path: string): boolean {
    for (const files of this.done.values()) if (files.has(path)) return true;
    return false;
  }

  private put(folder: string, path: string, bytes: string) {
    const files = this.done.get(folder);
    if (files) files.set(path, bytes);
    else this.done.set(folder, new Map([[path, bytes]]));
  }

  private drop(path: string) { for (const files of this.done.values()) files.delete(path); }

  /** Takes in what is stored: at the start, and before a save when another tab has written since. */
  private read() {
    let raw: string | null = null;
    try { raw = this.storage?.getItem(this.key) ?? null; } catch { /* storage blocked */ }
    if (raw === this.known) return;
    this.known = raw;
    const stored = parse(raw);
    if (!stored) return;
    for (const [folder, files] of Object.entries(stored.done)) {
      for (let i = 0; i < files.length; i += PATH_ID + BYTES_ID) {
        const path = files.slice(i, i + PATH_ID);
        if (!this.knows(path)) this.put(folder, path, files.slice(i + PATH_ID, i + PATH_ID + BYTES_ID));
      }
    }
    for (const [folder, root] of Object.entries(stored.roots)) if (!this.roots.has(folder)) this.roots.set(folder, root);
    for (const zip of stored.zips) this.finished.add(zip);
    for (const name of stored.exports) this.exports.add(name);
    for (const line of stored.old) this.old.add(line.replace(/^[^|]*/, plainName));
  }
}

/** What localStorage would not take, full or blocked, for as long as this tab is open. */
const inTab = new Map<string, string>();

export const browserStorage: RecordStorage = {
  getItem: (key) => inTab.get(key) ?? window.localStorage.getItem(key),
  setItem(key, text) {
    try {
      window.localStorage.setItem(key, text);
      inTab.delete(key);
    } catch {
      inTab.set(key, text);
    }
  },
  removeItem(key) {
    inTab.delete(key);
    window.localStorage.removeItem(key);
  },
};

function recordKeys(): string[] {
  let stored: string[] = [];
  try { stored = Object.keys(window.localStorage); } catch { /* storage blocked */ }
  return [...new Set([...inTab.keys(), ...stored])].filter((key) => key.startsWith(PREFIX));
}

/** The destinations in a workspace that have a record; null is its top level. */
export function destinationsOnRecord(workspaceId: string): (string | null)[] {
  const prefix = resumeKey(workspaceId, '');
  return recordKeys().filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length)).map((id) => (id === 'root' ? null : id));
}

/** Since when this browser has held a record from before records had a date. */
const UNDATED_SINCE = 'dosya.takeout.undated-since';

/** Clears away the records nobody has come back to. Called when the app loads, because those people do not open the import page. */
export function dropStaleRecords() {
  try {
    const storage = window.localStorage;
    const now = Date.now();
    const since = Number(storage.getItem(UNDATED_SINCE)) || now;
    let undated = false;
    for (const key of recordKeys()) {
      const at = Number(/^\{"at":(\d+)/.exec(storage.getItem(key) ?? '')?.[1]);
      undated ||= !at;
      if ((at || since) + KEEP_MS < now) storage.removeItem(key);
    }
    if (undated) storage.setItem(UNDATED_SINCE, String(since));
    else storage.removeItem(UNDATED_SINCE);
  } catch { /* storage full or blocked */ }
}
