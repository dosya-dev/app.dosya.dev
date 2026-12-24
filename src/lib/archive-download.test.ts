import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  archiveDownloadUrl, startArchiveDownload, chunkSelection,
  MAX_GET_IDS, MAX_CHUNKS, PART_STAGGER_MS, PART_SETTLE_MS,
} from './archive-download';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

const frames = () => [...document.body.querySelectorAll('iframe')];

/**
 * What a browser does with a frame and jsdom does not. Returns every address a
 * frame in the page was sent to.
 *
 * A frame that has no address yet fires `load` WHILE it is being put into the
 * page (HTML standard, "process the iframe attributes": "If url matches
 * about:blank and initialInsertion is true: Run the iframe load event steps
 * given element"). jsdom puts that event off when the frame has a listener and
 * drops it when an address follows, so code that sets the address too late
 * looks fine here and asks for nothing in a browser. That is why the event is
 * fired by hand.
 */
function framesLikeABrowser(): string[] {
  const requested: string[] = [];
  const insert = document.body.appendChild.bind(document.body);
  vi.spyOn(document.body, 'appendChild').mockImplementation(<T extends Node>(node: T): T => {
    insert(node);
    if (node instanceof HTMLIFrameElement) {
      if (node.hasAttribute('src')) requested.push(node.src);
      else node.dispatchEvent(new Event('load'));
    }
    return node;
  });
  const src = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'src')!;
  vi.spyOn(HTMLIFrameElement.prototype, 'src', 'set').mockImplementation(function (this: HTMLIFrameElement, url: string) {
    src.set!.call(this, url);
    // An address on a frame that is not in the page leads nowhere.
    if (this.isConnected) requested.push(this.src);
  });
  return requested;
}
const ids = (n: number, prefix = 'file') => Array.from({ length: n }, (_, i) => `${prefix}_${i}`);

// F4 (field report): a folder ZIP used to be fetched into memory as a Blob
// before the browser was handed an object URL - a 4 GB folder was 4 GB of
// tab memory, and nothing appeared in the downloads shelf until the whole
// archive had arrived. The stream now goes straight to the browser's own
// download machinery by navigating to the archive URL (cookie-authed; the
// session cookie is SameSite=Lax and this is a top-level GET, so it rides
// along).
describe('archiveDownloadUrl', () => {
  it('names the selected folders and files in the query string', () => {
    expect(archiveDownloadUrl('https://api.dosya.dev', { folderIds: ['fld_1'] }))
      .toBe('https://api.dosya.dev/api/files/download-archive?folder_ids=fld_1');
    expect(archiveDownloadUrl('', { fileIds: ['a', 'b'], folderIds: ['c'] }))
      .toBe('/api/files/download-archive?file_ids=a%2Cb&folder_ids=c');
  });

  it('omits empty selections', () => {
    expect(archiveDownloadUrl('', { fileIds: [], folderIds: ['c'] }))
      .toBe('/api/files/download-archive?folder_ids=c');
  });
});

describe('startArchiveDownload', () => {
  it('navigates to the archive URL rather than fetching it', async () => {
    const navigate = vi.fn();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await startArchiveDownload({ folderIds: ['fld_1'] }, { base: 'https://api.dosya.dev', navigate });
    expect(navigate).toHaveBeenCalledWith('https://api.dosya.dev/api/files/download-archive?folder_ids=fld_1');
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('does nothing for an empty selection', async () => {
    const navigate = vi.fn();
    await startArchiveDownload({}, { base: '', navigate });
    expect(navigate).not.toHaveBeenCalled();
  });

  // Fix round 2, MINOR 1: the buffered POST fallback this replaced could still
  // pull multiple gigabytes into tab memory (the endpoint caps at 5 GiB), which
  // is the exact failure the streaming fix existed to remove. A selection too
  // long for one URL is split into successive streamed downloads instead - the
  // archive never passes through this tab either way.
  it('splits a selection too long for one URL into successive streamed downloads', async () => {
    const navigate = vi.fn();
    const fetchMock = vi.fn();
    const createObjectURL = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(URL, 'createObjectURL').mockImplementation(createObjectURL);
    const fileIds = Array.from({ length: MAX_GET_IDS + 5 }, (_, i) => `file_${i}`);

    const { parts } = await startArchiveDownload({ fileIds }, { base: '', navigate });

    expect(parts).toBe(2);
    expect(navigate).toHaveBeenCalledTimes(2);
    // Nothing is buffered: the archive never passes through this tab.
    expect(fetchMock).not.toHaveBeenCalled();
    expect(createObjectURL).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();

    const requested = navigate.mock.calls.flatMap(([url]) => {
      const params = new URL(url as string, 'http://x').searchParams;
      const ids = (params.get('file_ids') ?? '').split(',').filter(Boolean);
      expect(ids.length).toBeLessThanOrEqual(MAX_GET_IDS);
      return ids;
    });
    // Every id downloaded exactly once, in order.
    expect(requested).toEqual(fileIds);
  });

  it('reports one part for a selection that fits in a single URL', async () => {
    const navigate = vi.fn();
    const { parts } = await startArchiveDownload({ folderIds: ['fld_1'] }, { base: '', navigate });
    expect(parts).toBe(1);
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it('refuses, with a sentence, a selection too large even to chunk', async () => {
    const navigate = vi.fn();
    const onError = vi.fn();

    const { parts } = await startArchiveDownload({ fileIds: ids(MAX_GET_IDS * MAX_CHUNKS + 1) }, { base: '', navigate, onError });

    expect(parts).toBe(0);
    expect(navigate).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
    // Fix round 3, MINOR 2: the sentence names the number of downloads the
    // selection would need and the ceiling on those - the two facts that
    // actually decided the refusal.
    const message = onError.mock.calls[0][0] as string;
    expect(message).toContain(String(MAX_CHUNKS + 1));
    expect(message).toContain(String(MAX_CHUNKS));
  });

  // Folders and files chunk separately, so the ceiling is a number of
  // DOWNLOADS, not of ids: one folder plus 5,999 files is 6,000 ids but 21
  // parts. The old message promised "up to 6000", which this selection obeys
  // and is refused anyway, and told the user to "download the folder itself" -
  // meaningless for a library Select-all that spans many folders.
  it('refuses a mixed selection on the part count, and says so without pointing at "the folder"', async () => {
    const onError = vi.fn();
    const navigate = vi.fn();

    const { parts } = await startArchiveDownload(
      { folderIds: ['fld_1'], fileIds: ids(MAX_GET_IDS * MAX_CHUNKS - 1) },
      { base: '', navigate, onError },
    );

    expect(parts).toBe(0);
    expect(navigate).not.toHaveBeenCalled();
    const message = onError.mock.calls[0][0] as string;
    expect(message).toContain('21');
    expect(message).not.toContain('download the folder itself');
  });
});

// Field report (2026-10-14): every folder and multi-select download arrived
// TWICE, as two identical ZIPs. The single-part path opened the URL with
// window.open(..., 'noopener') and treated a null return as "popup blocked",
// falling back to location.assign. The HTML spec makes window.open return
// null whenever noopener is set, so the fallback ran on every click.
describe('a single-part download starts exactly one navigation', () => {
  it('opens the archive once, through an anchor, and never falls back to the page itself', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const clicks: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicks.push(this.href);
      expect(this.target).toBe('_blank');
      expect(this.rel).toContain('noopener');
    });

    const { parts } = await startArchiveDownload({ folderIds: ['fld_1'] }, { base: 'https://api.dosya.dev' });

    expect(parts).toBe(1);
    expect(clicks).toEqual(['https://api.dosya.dev/api/files/download-archive?folder_ids=fld_1']);
    expect(open).not.toHaveBeenCalled();
    expect(frames()).toHaveLength(0);
    // The anchor is a vehicle for the click, not something left in the page.
    expect(document.body.querySelector('a')).toBeNull();
  });
});

describe('chunkSelection', () => {
  it('keeps folders and files together up to the cap and preserves order', () => {
    const chunks = chunkSelection({ fileIds: ['f1', 'f2', 'f3'], folderIds: ['d1', 'd2'] }, 2);
    expect(chunks).toEqual([
      { folderIds: ['d1', 'd2'], fileIds: [] },
      { folderIds: [], fileIds: ['f1', 'f2'] },
      { folderIds: [], fileIds: ['f3'] },
    ]);
  });

  it('returns a single chunk when everything fits', () => {
    expect(chunkSelection({ fileIds: ['f1'], folderIds: ['d1'] }, 300))
      .toEqual([{ folderIds: ['d1'], fileIds: ['f1'] }]);
  });

  it('is empty for an empty selection', () => {
    expect(chunkSelection({}, 300)).toEqual([]);
  });

  // Fix round 3, MINOR 3: exported, so a caller can pass anything. A size of 0
  // used to slice zero ids per pass and loop until the tab died.
  it('never loops forever on a nonsense size', () => {
    for (const size of [0, -5, 0.4, Number.NaN]) {
      const chunks = chunkSelection({ fileIds: ['f1', 'f2', 'f3'] }, size);
      expect(chunks.flatMap((c) => c.fileIds), `size ${size}`).toEqual(['f1', 'f2', 'f3']);
      for (const c of chunks) expect(c.fileIds.length + c.folderIds.length).toBe(1);
    }
  });
});

// Fix round 3, IMPORTANT: a multi-part download runs in hidden frames, and a
// frame that gets a 400/401/5xx used to fail in total silence while the page
// had already promised the ZIPs were on the way. A download never fires
// `load` - the browser turns the navigation into a save - so a `load` IS the
// failure signal: it means the server sent something the browser rendered
// instead. (jsdom loads no resources, so these tests fire the events the
// browser would.)
describe('multi-part downloads report what failed', () => {
  const manyIds = ids(MAX_GET_IDS * 5);

  it('starts the parts staggered rather than all at once', async () => {
    vi.useFakeTimers();
    const { parts } = await startArchiveDownload({ fileIds: manyIds }, { base: '' });
    expect(parts).toBe(5);

    // Only the first part is in flight; the rest are still queued.
    expect(frames()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(PART_STAGGER_MS);
    expect(frames()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(PART_STAGGER_MS * 3);
    expect(frames()).toHaveLength(5);
  });

  // The page sees that a part did not become a download, never why: signed
  // out, the hourly limit, a locked file and too much for one ZIP look alike.
  it('reports a mid-sequence failure through onError, and says only what it can know', async () => {
    vi.useFakeTimers();
    const onError = vi.fn();

    const { parts } = await startArchiveDownload({ fileIds: manyIds }, { base: '', onError });
    expect(parts).toBe(5);
    await vi.advanceTimersByTimeAsync(PART_STAGGER_MS * 4);
    expect(frames()).toHaveLength(5);

    // Part 3 comes back as a rendered error page rather than a download.
    frames()[2].dispatchEvent(new Event('load'));
    // Nothing is claimed until every part has had its say.
    expect(onError).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(PART_SETTLE_MS);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0]).toBe('1 of 5 ZIPs did not arrive. Try again, and if it keeps happening, select fewer items.');
  });

  it('counts an errored frame as a failed part too', async () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    await startArchiveDownload({ fileIds: manyIds }, { base: '', onError });
    await vi.advanceTimersByTimeAsync(PART_STAGGER_MS * 4);

    // The first dispatch fails part 1 and removes its frame, so the SECOND
    // dispatch lands on what is now the first remaining frame - part 2. Two
    // failed parts, and a removed frame that cannot be counted twice.
    frames()[0].dispatchEvent(new Event('error'));
    frames()[0].dispatchEvent(new Event('load'));
    await vi.advanceTimersByTimeAsync(PART_SETTLE_MS);

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0]).toContain('2 of 5');
  });

  it('says nothing when every part started', async () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    await startArchiveDownload({ fileIds: manyIds }, { base: '', onError });
    await vi.advanceTimersByTimeAsync(PART_STAGGER_MS * 4 + PART_SETTLE_MS);
    expect(onError).not.toHaveBeenCalled();
  });

  it('asks for every part, although an empty frame counts as loaded the moment it is inserted', async () => {
    vi.useFakeTimers();
    const requested = framesLikeABrowser();
    const onError = vi.fn();

    const { parts } = await startArchiveDownload({ fileIds: manyIds }, { base: 'https://api.dosya.dev', onError });
    // The first one goes out inside the click.
    expect(requested).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(PART_STAGGER_MS * 4 + PART_SETTLE_MS);

    expect(parts).toBe(5);
    expect(requested).toHaveLength(5);
    expect(requested.flatMap((url) => new URL(url).searchParams.get('file_ids')!.split(','))).toEqual(manyIds);
    expect(onError).not.toHaveBeenCalled();
  });

  // A download that began says nothing, and neither does a server that is
  // still reading 300 folders. Taking the frame away cancels the second, so
  // silence must never be a reason to do it.
  it('leaves a part alone for as long as the server needs to answer', async () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    await startArchiveDownload({ fileIds: manyIds }, { base: '', onError });
    await vi.advanceTimersByTimeAsync(PART_STAGGER_MS * 4);
    const started = frames();
    expect(started).toHaveLength(5);

    await vi.advanceTimersByTimeAsync(6 * 60 * 60_000);
    expect(frames()).toEqual(started);
    expect(onError).not.toHaveBeenCalled();
  });

  it('takes a refused part out of the page at once, and only that one', async () => {
    vi.useFakeTimers();
    await startArchiveDownload({ fileIds: manyIds }, { base: '' });
    await vi.advanceTimersByTimeAsync(PART_STAGGER_MS * 4);
    const started = frames();

    started[4].dispatchEvent(new Event('load'));
    expect(frames()).toEqual(started.slice(0, 4));
    await vi.advanceTimersByTimeAsync(PART_SETTLE_MS * 10);
    expect(frames()).toEqual(started.slice(0, 4));
  });

  it('corrects itself when parts are refused late, in one note for those that come together', async () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    await startArchiveDownload({ fileIds: manyIds }, { base: '', onError });
    await vi.advanceTimersByTimeAsync(PART_STAGGER_MS * 4);
    const started = frames();

    started[0].dispatchEvent(new Event('load'));
    await vi.advanceTimersByTimeAsync(PART_SETTLE_MS);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0]).toContain('1 of 5');

    // Half a minute later the server has read the folders of two more.
    await vi.advanceTimersByTimeAsync(30_000);
    started[1].dispatchEvent(new Event('load'));
    await vi.advanceTimersByTimeAsync(PART_SETTLE_MS / 2);
    started[3].dispatchEvent(new Event('load'));
    await vi.advanceTimersByTimeAsync(PART_SETTLE_MS);
    expect(onError).toHaveBeenCalledTimes(2);
    expect(onError.mock.calls[1][0]).toContain('3 of 5');
  });

  it('counts a part once and never says the same thing twice', async () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    await startArchiveDownload({ fileIds: manyIds }, { base: '', onError });
    await vi.advanceTimersByTimeAsync(PART_STAGGER_MS * 4);
    const [part] = frames();

    part.dispatchEvent(new Event('error'));
    part.dispatchEvent(new Event('load'));
    await vi.advanceTimersByTimeAsync(PART_SETTLE_MS);
    part.dispatchEvent(new Event('load'));
    await vi.advanceTimersByTimeAsync(PART_SETTLE_MS * 10);

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0]).toContain('1 of 5');
  });
});
