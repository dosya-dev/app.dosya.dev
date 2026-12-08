/**
 * The Library view's request shapes and the one merge rule, kept pure so
 * they are unit tested without React. Mirrors files-request.ts for the
 * listing. Serves the Photos, Videos and Documents feeds - one request
 * shape, kind picked at the call site.
 *
 * The API (GET /api/library?kind=…) returns items already grouped by month
 * with the month's FULL count on the first page and a keyset cursor. A
 * month may continue from one page into the next; `mergeLibraryPages` joins
 * those into one group so the header is never repeated.
 */
import { formatDateWith, formatNumber } from '@/lib/format-locale';
import { t } from '@/lib/i18n';
import type { FileItem } from '@/lib/file-types';
import { VIDEO_EXTS } from '@/lib/preview-formats.generated';

export const LIBRARY_PAGE_SIZE = 60;
export const LIBRARY_QUERY_ROOT = 'library';

export type LibraryKind = 'photos' | 'videos' | 'documents';
/**
 * What a feed may ask GET /api/library for: the Files kinds, plus Album's
 * `media` (photos and videos mixed, Live Photo twins left out). `media` has no
 * words of its own: it borrows the photos copy (copyKind).
 */
export type LibraryFeedKind = LibraryKind | 'media';

/** The kind whose words a feed uses: a mixed feed counts as photos. */
export function copyKind(kind: LibraryFeedKind): LibraryKind {
  return kind === 'media' ? 'photos' : kind;
}

/** A video row in a mixed feed (by type, else by extension). */
export function isVideoItem(item: { name: string; mime_type?: string | null }): boolean {
  if (item.mime_type) return item.mime_type.startsWith('video/');
  const dot = item.name.lastIndexOf('.');
  return dot >= 0 && VIDEO_EXTS.has(item.name.slice(dot + 1).toLowerCase());
}
export type LibrarySort = 'taken_desc' | 'taken_asc' | 'uploaded_desc';

/** The sidebar's type filters that open the library; every other filter is the folder listing. */
export function kindForFilter(filter: string): LibraryKind | null {
  if (filter === 'images') return 'photos';
  if (filter === 'videos') return 'videos';
  if (filter === 'documents') return 'documents';
  return null;
}

type KindCopy = {
  readonly title: string; readonly noun: string; readonly nounPlural: string; readonly searchPlaceholder: string;
  readonly emptyTitle: string; readonly emptyDescription: string; readonly primaryDateLabel: string;
};

// Each entry reads its text through getters, so it is translated when used
// (at render), never frozen at import time.
function kindCopy(
  titleKey: 'common.heading.photos' | 'files.heading.videos' | 'files.heading.documents',
  nounKey: 'files.label.photos' | 'files.label.videos' | 'files.label.documents',
  keys: { search: 'files.status.searchPhotos' | 'files.status.searchVideos' | 'files.status.searchDocuments';
    emptyTitle: 'files.empty.noPhotosYet' | 'files.empty.noVideosYet' | 'files.empty.noDocumentsYet';
    emptyDescription: 'files.label.photosYouUploadOrSyncToAnyFolderWill' | 'files.label.videosYouUploadOrSyncToAnyFolderWill' | 'files.label.documentsYouUploadOrSyncToAnyFolderWill';
    date: 'files.label.dateTaken' | 'files.label.dateCreated' },
): KindCopy {
  return {
    get title() { return t(titleKey); },
    get noun() { return t(nounKey, { count: 1 }); },
    get nounPlural() { return t(nounKey, { count: 2 }); },
    get searchPlaceholder() { return t(keys.search); },
    get emptyTitle() { return t(keys.emptyTitle); },
    get emptyDescription() { return t(keys.emptyDescription); },
    get primaryDateLabel() { return t(keys.date); },
  };
}

export const KIND_COPY: Record<LibraryKind, KindCopy> = {
  photos: kindCopy('common.heading.photos', 'files.label.photos', { search: 'files.status.searchPhotos', emptyTitle: 'files.empty.noPhotosYet', emptyDescription: 'files.label.photosYouUploadOrSyncToAnyFolderWill', date: 'files.label.dateTaken' }),
  videos: kindCopy('files.heading.videos', 'files.label.videos', { search: 'files.status.searchVideos', emptyTitle: 'files.empty.noVideosYet', emptyDescription: 'files.label.videosYouUploadOrSyncToAnyFolderWill', date: 'files.label.dateCreated' }),
  documents: kindCopy('files.heading.documents', 'files.label.documents', { search: 'files.status.searchDocuments', emptyTitle: 'files.empty.noDocumentsYet', emptyDescription: 'files.label.documentsYouUploadOrSyncToAnyFolderWill', date: 'files.label.dateCreated' }),
};

/** The wire sort values are the same for every kind; only the label of the primary date differs. */
export function sortOptionsFor(kind: LibraryKind): { value: LibrarySort; label: string }[] {
  const d = KIND_COPY[kind].primaryDateLabel;
  return [
    { value: 'taken_desc', label: t('files.label.dNewest', { d }) },
    { value: 'taken_asc', label: t('files.label.dOldest', { d }) },
    { value: 'uploaded_desc', label: t('files.label.dateUploadedNewest') },
  ];
}

export function plural(kind: LibraryFeedKind, n: number): string {
  const c = KIND_COPY[copyKind(kind)];
  return `${formatNumber(n)} ${n === 1 ? c.noun : c.nounPlural}`;
}

/** A listing row plus what the library feed adds. Assignable to FileItem, so the viewer and every action accept it. */
export interface LibraryItem extends FileItem {
  folder_id: string | null;
  /** Effective date, unix seconds: photos EXIF → source date → upload; videos and documents source date → upload. */
  taken_at: number;
  /**
   * Whether `taken_at` came from EXIF `captured_at` - a wall clock with no
   * zone - rather than from `source_created_at`/`created_at`, which are real
   * epochs. The server decides this per ROW, because the COALESCE behind
   * `taken_at` falls through: a screenshot or a stripped PNG is a photo whose
   * date is an ordinary epoch. Under `sort=uploaded_desc` it is false for
   * every row, EXIF photos included, because that mode returns the upload
   * instant rather than the capture date.
   */
  taken_is_wall_clock?: boolean;
}

/**
 * Should this row's date be read in UTC (the camera's own digits) or in the
 * viewer's zone? Purely the server's per-row flag - never the kind. The server
 * groups the feed by the same distinction, so following it is what keeps a
 * caption inside the month header it is printed under.
 *
 * The per-kind guess survives ONLY as the fallback for a server old enough not
 * to send the flag, where it is right for every photo that has EXIF and wrong
 * by the local offset for the ones that do not - exactly the behaviour that
 * shipped before the flag existed, and no worse.
 */
export function takenIsWallClockOf(item: LibraryItem, kind: LibraryFeedKind): boolean {
  const flag = item.taken_is_wall_clock;
  // Coerced rather than returned as-is: the contract says a JSON boolean, and
  // a server that regressed to SQLite's 1/0 should still be read for what it
  // means instead of leaking a number into a boolean prop.
  if (flag !== undefined && flag !== null) return !!flag;
  return kind === 'photos' || (kind === 'media' && !isVideoItem(item));
}

export interface LibraryPage {
  ok: boolean;
  kind?: LibraryFeedKind;
  months: { key: string; label: string; files: LibraryItem[] }[];
  next_cursor: string | null;
  /** First page only. */
  counts?: Record<string, number>;
  /** First page only. */
  total?: number;
  can_lock?: boolean;
  can_hide?: boolean;
}

/** Album's Archive: `exclude` is the timeline, `only` the Archive tab, `include` both. */
export type LibraryArchived = 'include' | 'exclude' | 'only';
/** Album's timeline chips. */
export type LibraryFilter = 'favourites' | 'live' | 'screenshots';

export interface LibraryView {
  workspaceId: string;
  kind: LibraryFeedKind;
  sort: LibrarySort;
  q: string;
  /** Unset leaves the server default (archived photos stay in Files' own feeds). */
  archived?: LibraryArchived;
  filter?: LibraryFilter;
  /** Set: the feed is this album's items (GET /api/albums/:id/items), same page shape. */
  albumId?: string;
}

/**
 * [root, workspaceId, kind, sort, q], plus one trailing object only when an
 * Album option is set - so the Files feeds keep the key they always had, and
 * index 2 stays the kind (useLibrary's placeholder rule reads it).
 */
export function libraryQueryKey(view: LibraryView) {
  const base = [LIBRARY_QUERY_ROOT, view.workspaceId, view.kind, view.sort, view.q] as const;
  if (!view.archived && !view.filter && !view.albumId) return base;
  return [...base, { archived: view.archived ?? null, filter: view.filter ?? null, albumId: view.albumId ?? null }] as const;
}

/**
 * Minutes EAST of UTC for the viewer's clock (Contract 4). `getTimezoneOffset`
 * reports minutes WEST, so Istanbul in summer is -180 there and +180 here.
 */
export function viewerTzOffset(): number {
  return -new Date().getTimezoneOffset();
}

export function libraryRequestPath(
  view: LibraryView,
  cursor: string | null,
  tzOffset: number = viewerTzOffset(),
): string {
  if (view.albumId) {
    // The album route's own listing: kind (photos and videos), search and
    // filters are the album's, so only paging, sort and the zone go along.
    const params = new URLSearchParams({
      workspace_id: view.workspaceId,
      limit: String(LIBRARY_PAGE_SIZE),
      sort: view.sort,
      tz_offset: String(tzOffset),
    });
    if (view.archived) params.set('archived', view.archived);
    if (cursor) params.set('cursor', cursor);
    return `/api/albums/${encodeURIComponent(view.albumId)}/items?${params}`;
  }
  const params = new URLSearchParams({
    workspace_id: view.workspaceId,
    kind: view.kind,
    limit: String(LIBRARY_PAGE_SIZE),
    sort: view.sort,
    // The server groups by month in THIS zone, so an 11pm photo lands in the
    // month the viewer took it in rather than UTC's.
    tz_offset: String(tzOffset),
  });
  if (view.q) params.set('q', view.q);
  if (view.archived) params.set('archived', view.archived);
  if (view.filter) params.set('filter', view.filter);
  if (cursor) params.set('cursor', cursor);
  return `/api/library?${params}`;
}

export interface MonthGroup {
  key: string;
  label: string;
  /** A short badge before the label, such as a trip stop's number on its map. */
  marker?: string;
  /** The month's full total from the server - right even while only part of the month is loaded. */
  count: number;
  files: LibraryItem[];
}

export interface Library {
  months: MonthGroup[];
  /** Every loaded item in stream order - what the viewer pages through and what Select all selects. */
  files: LibraryItem[];
  total: number;
  loaded: number;
  hasMore: boolean;
  canLock: boolean;
  canHide: boolean;
  /** Every month of the whole feed (YYYY-MM -> items), from the first page - loaded or not. Album's year rail reads it. */
  counts: Record<string, number>;
}

export function mergeLibraryPages(pages: LibraryPage[]): Library {
  const first = pages[0];
  const counts = first?.counts ?? {};
  const months: MonthGroup[] = [];
  const files: LibraryItem[] = [];
  const seen = new Set<string>();
  for (const page of pages) {
    for (const m of page.months) {
      const fresh = m.files.filter((f) => !seen.has(f.id));
      for (const f of fresh) seen.add(f.id);
      const last = months[months.length - 1];
      if (last && last.key === m.key) last.files.push(...fresh);
      else months.push({ key: m.key, label: m.label, count: counts[m.key] ?? m.files.length, files: [...fresh] });
      files.push(...fresh);
    }
  }
  const lastPage = pages[pages.length - 1];
  return {
    months,
    files,
    total: first?.total ?? 0,
    loaded: files.length,
    hasMore: !!lastPage && lastPage.next_cursor != null,
    canLock: first?.can_lock ?? false,
    canHide: first?.can_hide ?? false,
    counts,
  };
}

/**
 * "Jun 15, 2024" - the caption under a tile, in the viewer's own locale.
 *
 * The zone depends on what the value IS. A video's or document's `taken_at`
 * is a real instant (source date, else upload) and belongs in the viewer's
 * zone; the old fixed 'en-US' ignored their locale entirely. A photo's
 * `taken_at` comes from EXIF `captured_at` - a camera wall clock with no zone,
 * which the server reads as UTC and deliberately does NOT shift when it builds
 * the month header (apps/api/src/pages/api/library/index.ts). Formatting that
 * one locally captioned a 23:00 photo "Jul 1" under a "June" header, so
 * `wallClock` formats it back in UTC and returns the digits the camera
 * recorded. This is the one place a UTC pin is correct.
 */
export function formatItemDate(unixSeconds: number, opts: { wallClock?: boolean } = {}): string {
  const base: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' };
  return formatDateWith(unixSeconds, opts.wallClock ? { ...base, timeZone: 'UTC' } : base);
}

// ── Per-kind layout preference (grid vs. table) ─────────────

export type LibraryLayout = 'grid' | 'list';

export const LIBRARY_LAYOUT_KEY = 'dosya_library_layout';

const LIBRARY_KINDS: LibraryKind[] = ['photos', 'videos', 'documents'];

/** Documents read better as a table from the first visit; photos and videos as a grid. */
export function defaultLayoutFor(kind: LibraryKind): LibraryLayout {
  return kind === 'documents' ? 'list' : 'grid';
}

function defaultLayouts(): Record<LibraryKind, LibraryLayout> {
  return {
    photos: defaultLayoutFor('photos'),
    videos: defaultLayoutFor('videos'),
    documents: defaultLayoutFor('documents'),
  };
}

export function loadLibraryLayouts(): Record<LibraryKind, LibraryLayout> {
  const defaults = defaultLayouts();
  try {
    const saved = localStorage.getItem(LIBRARY_LAYOUT_KEY);
    if (!saved) return defaults;
    const parsed: unknown = JSON.parse(saved);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return defaults;
    const merged = { ...defaults };
    const record = parsed as Record<string, unknown>;
    for (const kind of LIBRARY_KINDS) {
      const value = record[kind];
      if (value === 'grid' || value === 'list') merged[kind] = value;
    }
    return merged;
  } catch {
    return defaults;
  }
}

export function saveLibraryLayout(kind: LibraryKind, layout: LibraryLayout): void {
  const current = loadLibraryLayouts();
  current[kind] = layout;
  try {
    localStorage.setItem(LIBRARY_LAYOUT_KEY, JSON.stringify(current));
  } catch {
    // Private windows, a full storage quota, or a locked-down environment
    // can all make this throw. The caller's in-memory UI state has already
    // moved on, so losing the persisted preference is fine - crashing the
    // page over it is not.
  }
}
