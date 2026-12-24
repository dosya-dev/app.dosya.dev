/**
 * Folder and multi-select ZIP downloads.
 *
 * The archive is streamed by the API; the browser's own download machinery is
 * the only thing that can write a multi-gigabyte stream to disk without
 * holding it in memory. The page therefore NAVIGATES to the archive URL
 * instead of fetching it into a Blob, which pinned the whole archive in tab
 * memory and showed nothing in the downloads shelf until the last byte
 * arrived. Auth rides on the session cookie: it is SameSite=Lax and this is a
 * top-level GET, so the browser sends it to the API origin.
 *
 * A very large SELECTION (not a large archive) does not fit in a URL: the
 * library view accumulates pages by infinite scroll, so "Select all" can name
 * thousands of ids, and past MAX_GET_IDS the query string exceeds the ~16 KB
 * request line servers and proxies accept. Those are SPLIT into successive
 * downloads of at most MAX_GET_IDS ids each - several ZIPs, each streamed.
 * Posting the whole selection and buffering the response would be one file,
 * but it would put up to 5 GiB (the endpoint's own cap) back into this tab,
 * which is the failure all of this exists to avoid.
 */
import { API_BASE } from '@/api/client';
import { t } from '@/lib/i18n';

export interface ArchiveSelection {
  fileIds?: string[];
  folderIds?: string[];
}

/**
 * Ids per request line. A dosya id is ~21 characters plus a separator, so 300
 * of them is roughly 6.6 KB of query string - comfortably inside the ~16 KB
 * every mainstream server accepts (nginx's default `large_client_header_buffers`
 * is 8 KB per buffer), with room for the origin and the rest of the URL.
 */
export const MAX_GET_IDS = 300;

/**
 * How many downloads one action may start. Twenty ZIPs is already a lot to ask
 * of someone; beyond that the honest answer is "download the folder instead",
 * which is one request for any number of files.
 */
export const MAX_CHUNKS = 20;

const ARCHIVE_PATH = '/api/files/download-archive';

export function archiveDownloadUrl(base: string, sel: ArchiveSelection): string {
  const params = new URLSearchParams();
  if (sel.fileIds && sel.fileIds.length > 0) params.set('file_ids', sel.fileIds.join(','));
  if (sel.folderIds && sel.folderIds.length > 0) params.set('folder_ids', sel.folderIds.join(','));
  return `${base}${ARCHIVE_PATH}?${params}`;
}

/**
 * Split a selection into URL-sized pieces. Folders and files are only mixed in
 * a single chunk that holds everything; past that they are chunked separately,
 * so a part is either "some folders" or "some files" and each ZIP has an
 * obvious shape.
 */
export function chunkSelection(sel: ArchiveSelection, size: number): Required<ArchiveSelection>[] {
  const fileIds = sel.fileIds ?? [];
  const folderIds = sel.folderIds ?? [];
  if (fileIds.length + folderIds.length === 0) return [];
  // Exported, so the argument is not ours to trust: a size of 0 (or a NaN, or
  // a fraction) sliced nothing per pass and looped until the tab died.
  const step = Number.isFinite(size) ? Math.max(1, Math.floor(size)) : 1;
  if (fileIds.length + folderIds.length <= step) return [{ folderIds, fileIds }];

  const chunks: Required<ArchiveSelection>[] = [];
  for (let i = 0; i < folderIds.length; i += step) {
    chunks.push({ folderIds: folderIds.slice(i, i + step), fileIds: [] });
  }
  for (let i = 0; i < fileIds.length; i += step) {
    chunks.push({ folderIds: [], fileIds: fileIds.slice(i, i + step) });
  }
  return chunks;
}

export interface ArchiveDownloadOptions {
  base?: string;
  /** Test seam for the download mechanism. */
  navigate?: (url: string) => void;
  /**
   * Called with a sentence when the selection is refused, and when parts of it
   * did not come. The second can be minutes after the click, when the person
   * looks elsewhere, so it brings the toast options that keep it on screen
   * until it is closed or a note with newer numbers replaces it. Pass them on.
   */
  onError?: (message: string, note?: { duration: number; key: string }) => void;
}

/** `parts` is how many downloads were started; 0 means the selection was refused. */
export async function startArchiveDownload(
  sel: ArchiveSelection,
  opts: ArchiveDownloadOptions = {},
): Promise<{ parts: number }> {
  const base = opts.base ?? API_BASE;
  const chunks = chunkSelection(sel, MAX_GET_IDS);
  if (chunks.length === 0) return { parts: 0 };

  if (chunks.length > MAX_CHUNKS) {
    // The ceiling is a number of DOWNLOADS, not of ids: folders and files
    // chunk separately, so one folder plus 5,999 files is 6,000 ids but 21
    // parts. Quoting an id count would have described a limit this selection
    // obeys while being refused anyway.
    opts.onError?.(
      t('common.description.thatSelectionWouldNeedChunkscountSeparateDownloadsAndMaxChunksIsThe', {
        chunksCount: chunks.length, MAX_CHUNKS,
      }),
    );
    return { parts: 0 };
  }

  const urls = chunks.map((chunk) => archiveDownloadUrl(base, chunk));

  // One part opens a tab, so the API's own refusal (an empty folder answers
  // 400) is visible where the user is looking. Several parts go through hidden
  // frames instead: a popup blocker stops every window.open after the first,
  // and twenty tabs would be hostile even if it did not.
  if (opts.navigate) {
    for (const url of urls) opts.navigate(url);
    return { parts: urls.length };
  }
  if (urls.length === 1) {
    openInTab(urls[0]);
    return { parts: 1 };
  }

  // The caller says "arriving as N ZIPs" straight away. What the server
  // refuses is reported when it says so, seconds or minutes later.
  runPartsInFrames(urls, opts.onError);
  return { parts: urls.length };
}

/**
 * Interval between part starts. Behind an HTTP/1.1 proxy the browser only
 * holds six connections per origin, so firing twenty requests at once buries
 * the last ones in a queue; spacing the starts keeps that queue short.
 */
export const PART_STAGGER_MS = 400;

/**
 * How long it has to stay quiet, with no part starting and none refused,
 * before the page says how many were refused. Refusals tend to come together,
 * and one note with the final numbers is worth more than five in a row.
 */
export const PART_SETTLE_MS = 4000;

let downloads = 0;

/**
 * Run the parts in hidden frames and report the ones that did not become
 * downloads.
 *
 * `load` means the server answered with something the browser RENDERED - an
 * error page, a JSON refusal - rather than an attachment, so it is the failure
 * signal; `error` is a navigation that did not happen at all. A part of 300
 * folder ids can expand to arbitrarily many files and trip the endpoint's own
 * 5 GiB / 10,000-entry caps, so this is a case that happens rather than a
 * theoretical one. Without it the page had already promised every ZIP was on
 * its way while some of them silently never started.
 *
 * A download that began gives no event at all, and neither does a server that
 * is still reading those 300 folders. So a silent part counts as started, a
 * refusal that comes later corrects the numbers in a new note, and the frame
 * of a silent part stays in the page: taking it out would cancel a request
 * that has no answer yet.
 */
function runPartsInFrames(urls: string[], onError?: ArchiveDownloadOptions['onError']): void {
  // One note per download: two that run side by side each keep their own.
  const note = { duration: Infinity, key: `archive-${++downloads}` };
  let failed = 0;
  let reported = 0;
  let quiet = 0;

  const reportWhenQuiet = () => {
    window.clearTimeout(quiet);
    quiet = window.setTimeout(() => {
      if (failed === reported) return;
      reported = failed;
      onError?.(
        t('common.error.urlslengthfailedOfUrlscountDownloadsStartedFailedCouldNotBePrepared', { failed, urlsCount: urls.length }),
        note,
      );
    }, PART_SETTLE_MS);
  };

  const start = (url: string) => {
    const frame = document.createElement('iframe');
    frame.hidden = true;
    let refused = false;
    const refuse = () => {
      if (refused) return;
      refused = true;
      frame.remove();
      failed += 1;
      reportWhenQuiet();
    };
    frame.addEventListener('load', refuse);
    frame.addEventListener('error', refuse);
    // The address goes in BEFORE the frame goes into the page. A frame without
    // one is an empty document, which the browser reports as loaded while it is
    // still inserting it: every part looked refused before it was asked for.
    frame.src = url;
    document.body.appendChild(frame);
    reportWhenQuiet();
  };

  // The first part goes now, inside the click that asked for it; the rest are
  // spaced out behind it.
  urls.forEach((url, index) => {
    if (index === 0) start(url);
    else window.setTimeout(() => start(url), index * PART_STAGGER_MS);
  });
}

/**
 * Same shape the single-file Download action uses (`window.open(..., '_blank')`
 * in files.tsx): an `attachment` response closes the new tab straight into the
 * downloads shelf, and a refusal shows there rather than replacing the app
 * itself, which `location.assign` would do.
 *
 * An anchor click rather than `window.open`. This used to call
 * `window.open(url, '_blank', 'noopener')` and fall back to
 * `location.assign(url)` when it returned null, reading null as "popup
 * blocked". The HTML spec makes window.open return null WHENEVER noopener is
 * set, so the fallback ran on every click and each folder download arrived as
 * two identical ZIPs. A click on a `target=_blank` anchor inside the user
 * gesture is not subject to the popup blocker and needs no return value, so
 * there is nothing to fall back from.
 */
function openInTab(url: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener';
  a.hidden = true;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
