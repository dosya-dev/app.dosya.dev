/**
 * What a set of Takeout zips becomes in dosya, decided from the file lists
 * alone (no file is read here, so planning 100 GB takes a moment).
 *
 *   Takeout/Google Photos/Holiday 2024/IMG_1.jpg  ->  Google Takeout/Google Photos/Holiday 2024/IMG_1.jpg
 *   Takeout/Drive/Work/plan.docx                   ->  Google Takeout/Drive/Work/plan.docx
 *
 * Folder names stay Google's, so an album is a folder of the same name. In
 * the Photos tree the JSON files are never uploaded: their date and place
 * travel with the photo instead (see sidecar.ts). A photo that sits in an
 * album AND in a "Photos from 2024" folder is kept once, in the album.
 */
import { findSidecar, stem } from './sidecar';
import type { ZipEntry } from './zip';

export const ROOT_FOLDER = 'Google Takeout';
const DRIVE = 'Drive';
const DRIVE_FOLDER = `${ROOT_FOLDER}/${DRIVE}`;

export interface Archive { file: File; entries: ZipEntry[] }

export interface EntryRef { archive: number; entry: ZipEntry }

export type ItemKind = 'photo' | 'video' | 'file';

export interface PlanItem extends EntryRef {
  /** The path in the export and the bytes there, whichever zip holds them. */
  key: string;
  /** Destination folder path under the chosen folder, ROOT_FOLDER first. */
  dir: string;
  name: string;
  /** Another export has other bytes in the same place, so this one is called something else in dosya than in its zip. */
  beside?: true;
  kind: ItemKind;
  /** The JSON holding Google's date and place, when this is a photo or video that has one. */
  sidecar?: EntryRef;
  /** In the Photos tree: one of the notes in the chosen zips tells. */
  inPhotos?: true;
  /** In what can be an album's folder, as it does not look like a year folder. */
  inAlbum?: true;
  /** In what looks like a year folder: left out when the same photo is in an album. One of the two has to be `inPhotos`. */
  albumWins?: true;
}

/** How many of what a set of items holds. */
export interface Count {
  bytes: number;
  photos: number;
  videos: number;
  albums: number;
  driveFiles: number;
  otherFiles: number;
}

export interface Plan extends Count {
  items: PlanItem[];
  /** Photos and videos with a sidecar to read. */
  withSidecar: number;
  /** Year-folder copies left out because the same photo is in an album. */
  duplicatesSkipped: number;
}

const PHOTO_EXT = new Set(['jpg', 'jpeg', 'heic', 'heif', 'png', 'gif', 'webp', 'tif', 'tiff', 'bmp', 'dng', 'cr2', 'cr3', 'nef', 'arw', 'orf', 'rw2', 'raf', 'avif']);
const VIDEO_EXT = new Set(['mp4', 'mov', 'm4v', '3gp', 'avi', 'mkv', 'webm', 'mts', 'm2ts', 'wmv', 'mpg', 'mpeg']);

export function kindOf(name: string): ItemKind {
  const e = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  if (PHOTO_EXT.has(e)) return 'photo';
  if (VIDEO_EXT.has(e)) return 'video';
  return 'file';
}

/**
 * Google's year folders ("Photos from 2024", "Fotos von 2024", "Photos de 2024").
 * A folder only counts when it also holds no JSON of its own beyond sidecars:
 * an album carries a metadata file, so "Summer 2024" the album never matches.
 */
const YEAR_FOLDER = /^\D{0,40}(19|20)\d{2}$/;

const isJson = (name: string) => name.toLowerCase().endsWith('.json');

/**
 * An album's own file: "metadata.json", in the language of the account. The
 * note of a photo begins with the photo's name, so it has ".jpg" in it or is
 * long enough to have been cut (sidecar.ts). A year folder can hold one without
 * its photo, when that is in another zip.
 */
const isAlbumFile = (name: string) => /^[^.]{1,29}\.json$/i.test(name);

const keyOf = (e: ZipEntry) => `${e.name}|${e.size.toString(36)}|${e.crc32.toString(36)}`;

const leaf = ({ entry }: EntryRef) => entry.name.slice(entry.name.lastIndexOf('/') + 1);

/** The same photo in an album and in a year folder: same name, size and CRC. */
export const photoKey = (ref: EntryRef) => `${leaf(ref).toLowerCase()}|${ref.entry.size}|${ref.entry.crc32}`;

export function countItems(items: Iterable<PlanItem>): Count {
  const n: Count = { bytes: 0, photos: 0, videos: 0, albums: 0, driveFiles: 0, otherFiles: 0 };
  const albums = new Set<string>();
  for (const { entry, kind, dir, inAlbum } of items) {
    n.bytes += entry.size;
    if (kind === 'photo') n.photos++;
    else if (kind === 'video') n.videos++;
    else if (dir === DRIVE_FOLDER || dir.startsWith(`${DRIVE_FOLDER}/`)) n.driveFiles++;
    else n.otherFiles++;
    if (inAlbum && kind !== 'file') albums.add(dir);
  }
  n.albums = albums.size;
  return n;
}

/** One file of a folder. The same path can hold other bytes in another export, which is then a file of its own. */
interface Source extends EntryRef { archives: number[] }

/** A folder in dosya: every name in it, with what the zips have under that name, from the newest export first. */
interface Folder { path: string; files: Map<string, Source[]> }

/** The top folder that every entry shares, if there is one. */
function commonTop(archives: Archive[]): string | null {
  let top: string | null = null;
  for (const a of archives) {
    for (const e of a.entries) {
      const first = e.name.split('/')[0];
      if (!e.name.includes('/')) return null;
      if (top === null) top = first;
      else if (top !== first) return null;
    }
  }
  return top;
}

/**
 * The top folders to take off. An export keeps all it has in "Takeout", and that
 * one goes also when something else is next to it, in its zip or in another one.
 * Left on, the whole export would be one product, and its own notes and settings
 * dropped with the JSON files of its photos. Other zips lose the folder they all share.
 */
function topFolders(archives: Archive[]): Set<string | null> {
  const shared = commonTop(archives);
  if (shared !== null) return new Set([shared]);
  return new Set(['Takeout', ...archives.filter((a) => parsePartName(a.file.name)).map((a) => commonTop([a]))]);
}

/** The archives' indexes, the newest export first and zips that do not tell their date last. */
function newestFirst(archives: Archive[]): number[] {
  const dates = archives.map((a) => parsePartName(a.file.name)?.exportId ?? '');
  return archives.map((_, i) => i).sort((a, b) => dates[b].localeCompare(dates[a]));
}

/** Beside a photo in Google Photos: "beach.jpg.supplemental-metadata.json", or what was left of it when Google cut the name. */
function isNote(name: string): boolean {
  const m = /^(.+\.[a-z0-9]{2,4})(\.s[a-z-]*)(?:\(\d+\))?\.json$/i.exec(name);
  return !!m && '.supplemental-metadata'.startsWith(m[2]) && kindOf(m[1]) !== 'file';
}

const MAX_NAME = 255;

/**
 * A free name for a file whose own name is taken by the one of a newer export:
 * "report (2026-10-30).docx", or the zip's name where that tells no date. It
 * does not count up, because an import of other zips would count differently and
 * dosya would take the file for a new version of the one with that number.
 */
function nameBeside(name: string, zip: string, taken: { has(name: string): boolean }): string {
  const base = stem(name);
  const ext = name.slice(base.length);
  const id = parsePartName(zip)?.exportId;
  const day = id ? `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}` : stem(plainName(zip)).slice(0, 40).trim() || 'zip';
  const label = (text: string) => ` (${text})${ext}`;
  const make = (text: string) => base.slice(0, MAX_NAME - label(text).length) + label(text);
  let free = make(day);
  if (id && taken.has(free)) free = make(`${day} ${id.slice(9, 11)}.${id.slice(11, 13)}.${id.slice(13, 15)}`);
  for (let n = 2; taken.has(free); n++) free = make(`${day} ${n}`);
  return free;
}

/**
 * The notes of a folder that holds files of several exports. A photo gets the
 * one of its own export. Another export has other photos under the same names, so
 * its note counts only when a zip that was renamed leaves open whose it is, and
 * nothing else has the photo's name or the note's.
 */
function pairAcrossExports(folder: Folder, archives: Archive[], sidecars: Map<EntryRef, EntryRef>) {
  const ids = archives.map((a, i) => parsePartName(a.file.name)?.exportId ?? i);
  const known = (source: Source) => source.archives.some((i) => typeof ids[i] === 'string');
  const byExport = new Map<string | number, { notes: Map<string, EntryRef>; media: string[] }>();
  const unsure = { all: new Map<string, EntryRef>(), renamed: new Map<string, EntryRef>() };
  for (const [name, sources] of folder.files) {
    for (const source of sources) {
      for (const id of new Set(source.archives.map((i) => ids[i]))) {
        let own = byExport.get(id);
        if (!own) byExport.set(id, own = { notes: new Map(), media: [] });
        if (!isJson(name)) own.media.push(name);
        else if (!own.notes.has(name)) own.notes.set(name, source);
      }
    }
    if (!isJson(name) || sources.length > 1) continue;
    unsure.all.set(name, sources[0]);
    if (!known(sources[0])) unsure.renamed.set(name, sources[0]);
  }
  const media = [...folder.files.keys()].filter((name) => !isJson(name));
  const names = new Map([...byExport.values(), { notes: unsure.all }, { notes: unsure.renamed }].map(({ notes }) => [notes, new Set(notes.keys())]));
  for (const name of media) {
    if (kindOf(name) === 'file') continue;
    const sources = folder.files.get(name)!;
    for (const source of sources) {
      const places = [...new Set(source.archives.map((i) => ids[i]))].map((id) => byExport.get(id)!);
      if (sources.length === 1) places.push({ notes: known(source) ? unsure.renamed : unsure.all, media });
      for (const place of places) {
        const hit = findSidecar(name, names.get(place.notes)!, place.media);
        if (!hit) continue;
        sidecars.set(source, place.notes.get(hit)!);
        break;
      }
    }
  }
}

export function buildPlan(archives: Archive[], opts: { dedupeAlbums: boolean } = { dedupeAlbums: true }): Plan {
  // Every file, grouped by its folder in dosya across ALL parts: a photo and
  // its sidecar can land in different zips of one export. The same bytes in the
  // same place are one file. Other bytes there are another one, and the one of
  // the newest export keeps the name.
  const folders = new Map<string, Folder>();
  const byPath = new Map<string, Folder>();
  const tops = topFolders(archives);
  for (const archive of newestFirst(archives)) {
    for (const entry of archives[archive].entries) {
      if (entry.isDir || !entry.name) continue;
      const cut = entry.name.lastIndexOf('/') + 1;
      const full = entry.name.slice(0, cut);
      let folder = byPath.get(full);
      if (!folder) {
        const top = full.slice(0, full.indexOf('/'));
        const path = full.slice(tops.has(top) ? top.length + 1 : 0, -1);
        folder = folders.get(path);
        if (!folder) folders.set(path, folder = { path, files: new Map() });
        byPath.set(full, folder);
      }
      const name = entry.name.slice(cut);
      const sources = folder.files.get(name);
      const same = sources?.find((s) => s.entry.size === entry.size && s.entry.crc32 === entry.crc32);
      if (same) same.archives.push(archive);
      else if (sources) sources.push({ archive, entry, archives: [archive] });
      else folder.files.set(name, [{ archive, entry, archives: [archive] }]);
    }
  }

  const product = (path: string) => path.split('/')[0];

  // A product is the Photos tree when its JSON files are sidecars of its
  // media, which works whatever language the folder is named in. The photos
  // can all be in zips that are not chosen: then the notes' own names tell.
  const exportIds = archives.map((a) => parsePartName(a.file.name)?.exportId);
  const sidecars = new Map<EntryRef, EntryRef>();
  const photoProducts = new Set<string>();
  const albumFolders = new Set<string>();
  for (const folder of folders.values()) {
    // Drive holds people's own files, a JSON next to a picture as well.
    if (product(folder.path) === DRIVE) continue;
    const all = [...folder.files.keys()];
    const names = new Set(all.filter(isJson));
    if (names.size === 0) continue;
    const mediaNames = all.filter((name) => !isJson(name));
    const exports = new Set<string>();
    let several = false;
    for (const sources of folder.files.values()) {
      several ||= sources.length > 1;
      for (const s of sources) for (const i of s.archives) if (exportIds[i]) exports.add(exportIds[i]);
    }
    several ||= exports.size > 1;
    if (several) pairAcrossExports(folder, archives, sidecars);
    let photos = photoProducts.has(product(folder.path)) || [...names].some(isNote);
    for (const name of mediaNames) {
      if (several && photos) break;
      if (kindOf(name) === 'file') continue;
      const hit = findSidecar(name, names, mediaNames);
      if (!hit) continue;
      photos = true;
      if (!several) sidecars.set(folder.files.get(name)![0], folder.files.get(hit)![0]);
    }
    if (photos) photoProducts.add(product(folder.path));
    // The note of a photo that had no ".jpg" in its name at Google has none either: "20030616.json".
    const own = [...names].filter(isAlbumFile);
    const photoNames = new Set(own.length > 0 ? mediaNames.map(stem) : []);
    if (own.some((name) => !photoNames.has(stem(name)))) albumFolders.add(folder.path);
  }

  const inPhotos = (path: string) => path !== '' && photoProducts.has(product(path));
  const looksLikeYear = (path: string) =>
    path.includes('/') && YEAR_FOLDER.test(path.slice(path.lastIndexOf('/') + 1)) && !albumFolders.has(path);
  const isYearFolder = (path: string) => inPhotos(path) && looksLikeYear(path);

  const inAlbum = new Set<string>();
  if (opts.dedupeAlbums) {
    for (const folder of folders.values()) {
      if (!inPhotos(folder.path) || isYearFolder(folder.path)) continue;
      for (const [name, sources] of folder.files) if (!isJson(name)) for (const s of sources) inAlbum.add(photoKey(s));
    }
  }

  const items: PlanItem[] = [];
  let withSidecar = 0;
  let duplicatesSkipped = 0;
  const sorted = [...folders.values()].sort((a, b) => a.path.localeCompare(b.path));
  for (const folder of sorted) {
    const photos = inPhotos(folder.path);
    const year = isYearFolder(folder.path);
    const albumWins = opts.dedupeAlbums && looksLikeYear(folder.path);
    const album = !looksLikeYear(folder.path) && !['', DRIVE].includes(product(folder.path));
    const dir = folder.path ? `${ROOT_FOLDER}/${folder.path}` : ROOT_FOLDER;
    const added = new Set<string>();
    const taken = { has: (name: string) => folder.files.has(name) || added.has(name) };
    for (const [own, sources] of folder.files) for (const ref of sources) {
      if (photos && isJson(own)) continue;
      // Takeout's own index page at the top of every export.
      if (folder.path === '' && own.toLowerCase() === 'archive_browser.html') continue;
      if (year && inAlbum.has(photoKey(ref))) { duplicatesSkipped++; continue; }
      const kind = photos ? kindOf(own) : 'file';
      const beside = ref !== sources[0];
      const name = beside ? nameBeside(own, archives[ref.archive].file.name, taken) : own;
      if (beside) added.add(name);
      const item: PlanItem = { archive: ref.archive, entry: ref.entry, key: keyOf(ref.entry), dir, name, kind };
      const sidecar = sidecars.get(ref);
      if (beside) item.beside = true;
      if (sidecar) { item.sidecar = { archive: sidecar.archive, entry: sidecar.entry }; withSidecar++; }
      if (photos) item.inPhotos = true;
      if (album && (photos || kindOf(own) !== 'file')) item.inAlbum = true;
      if (albumWins) item.albumWins = true;
      items.push(item);
    }
  }
  return { items, ...countItems(items), withSidecar, duplicatesSkipped };
}

/**
 * A Takeout zip's name without the number a browser adds when it downloads the
 * zip a second time: "...-001 (1).zip", "...-001(1).zip", or "...-001-1.zip"
 * and "...-001 2.zip" on a Mac.
 */
export const plainName = (fileName: string) =>
  fileName.trim().replace(/^(takeout-.*?)(?:(-\d{3})-\d{1,2}| ?\(\d{1,3}\)| \d{1,3})(\.zip)$/i, '$1$2$3');

/**
 * Which export and which part a Takeout file is. Google names parts
 * takeout-20261030T081200Z-3-001.zip today, where 3 is the part and 001
 * numbers the zips within it; older exports were takeout-...Z-003.zip.
 */
export function parsePartName(fileName: string): { exportId: string; part: number; zip?: number } | null {
  const m = /^takeout-(\d{8}T\d{6}Z)-(?:(\d{1,4})-)?(\d{1,4})\.zip$/i.exec(plainName(fileName));
  if (!m) return null;
  return m[2] ? { exportId: m[1], part: Number(m[2]), zip: Number(m[3]) } : { exportId: m[1], part: Number(m[3]) };
}

export interface MissingPart { exportId: string; part: number; /** Set when only this zip of the part is missing. */ zip?: number }

/**
 * Part numbers missing below the highest one, for each export among the chosen
 * files, and zips missing between those of one part. The last of either cannot
 * be known. `before` names zips an earlier import went through: those are not
 * missing either.
 */
export function missingParts(fileNames: string[], before: string[] = []): MissingPart[] {
  const byExport = new Map<string, Map<number, Set<number>>>();
  const see = (fileName: string, chosen: boolean) => {
    const p = parsePartName(fileName);
    if (!p) return;
    let parts = byExport.get(p.exportId);
    if (!parts) {
      if (!chosen) return;
      byExport.set(p.exportId, parts = new Map());
    }
    const zips = parts.get(p.part) ?? new Set();
    if (p.zip !== undefined) zips.add(p.zip);
    parts.set(p.part, zips);
  };
  for (const n of fileNames) see(n, true);
  for (const n of before) see(n, false);
  const out: MissingPart[] = [];
  for (const [exportId, parts] of byExport) {
    const max = Math.max(...parts.keys());
    for (let part = 1; part <= max; part++) {
      const zips = parts.get(part);
      if (!zips) { out.push({ exportId, part }); continue; }
      // One zip on its own does not tell that its part has several.
      if (zips.size < 2) continue;
      const last = Math.max(...zips);
      for (let zip = 1; zip < last; zip++) if (!zips.has(zip)) out.push({ exportId, part, zip });
    }
  }
  return out;
}
