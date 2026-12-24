/**
 * Works out what "Empty trash" would delete, before the person confirms it.
 *
 * The trash view shows one page at a time, so emptying it from the rows on
 * screen would leave everything past the first page behind. This reads every
 * page of the trash root and returns the ids this member is allowed to purge.
 * Collecting first and deleting second is deliberate: the confirm dialog shows
 * the real number, and the run deletes exactly that set.
 *
 * There is no bulk-purge endpoint. Each id is then purged through the same
 * per-item doors the row menu uses, so every server-side gate (role, lock,
 * hidden, backup lock) is asked per item as usual.
 */
import type { FileItem, FolderItem } from '@/lib/file-types';

/** The largest page /api/files serves. */
export const TRASH_PAGE_SIZE = 500;

/** Hard stop on paging: 2,000 pages of 500 is a million files. */
const MAX_PAGES = 2000;

export interface TrashPage {
  folders: FolderItem[];
  files: FileItem[];
  pagination?: { total_pages: number } | null;
}

export interface TrashContents {
  fileIds: string[];
  folderIds: string[];
  /** Items in the trash this member may not purge (someone else's, or not a trash root). */
  skipped: number;
}

export function trashPagePath(workspaceId: string, page: number): string {
  const params = new URLSearchParams({
    workspace_id: workspaceId,
    deleted: '1',
    page: String(page),
    per_page: String(TRASH_PAGE_SIZE),
  });
  return `/api/files?${params}`;
}

export async function collectTrash(
  fetchPage: (page: number) => Promise<TrashPage>,
  can: { file: (f: FileItem) => boolean; folder: (f: FolderItem) => boolean },
  opts: { shouldStop?: () => boolean } = {},
): Promise<TrashContents> {
  const fileIds = new Set<string>();
  const folderIds = new Set<string>();
  const skippedIds = new Set<string>();

  for (let page = 1; page <= MAX_PAGES; page++) {
    if (opts.shouldStop?.()) break;
    const res = await fetchPage(page);

    // Folders come back whole on every page; the sets absorb the repeats.
    for (const f of res.folders) {
      // Only a trash root can be purged (a descendant 400s), as the row menu says.
      if (f.is_trash_root && can.folder(f)) folderIds.add(f.id);
      else skippedIds.add(f.id);
    }
    for (const f of res.files) {
      if (can.file(f)) fileIds.add(f.id);
      else skippedIds.add(f.id);
    }

    // The page count ends the run, never the length of a page: the server cuts
    // the pages first and then leaves out what this member may not see, so any
    // page can be short. Only an answer without a count is judged by its length.
    const totalPages = res.pagination?.total_pages;
    if (totalPages !== undefined ? page >= totalPages : res.files.length < TRASH_PAGE_SIZE) break;
  }

  return { fileIds: [...fileIds], folderIds: [...folderIds], skipped: skippedIds.size };
}

/**
 * Whether what was typed names the workspace. Surrounding spaces are
 * forgiven (a trailing space from autocomplete is not a different name); case
 * and everything else must match, as on the delete-workspace dialog.
 */
export function confirmNameMatches(typed: string, workspaceName: string): boolean {
  const want = workspaceName.trim();
  return want.length > 0 && typed.trim() === want;
}
