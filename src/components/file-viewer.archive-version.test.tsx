// A file inside an archive is asked for by its number, and the same number is
// another file in another version. So the pane works on one version, from the
// list it shows to the last request of a save, whatever happens to the file in
// the meantime. These run the real viewer against a small server that keeps
// several versions of one zip.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

vi.mock('@/components/comments/api', () => ({
  listComments: vi.fn().mockResolvedValue([]), postComment: vi.fn(), deleteComment: vi.fn(),
  editComment: vi.fn(), searchMentionable: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/lib/personas-device/engine-host', () => import('@/lib/personas-device/__fixtures__/fake-host'));
vi.mock('@/components/pdf-viewer/pdf-viewer', () => {
  const PdfViewer = (p: { rawUrl: string; downloadUrl: string }) =>
    createElement('div', { 'data-testid': 'pdf', 'data-raw': p.rawUrl, 'data-download': p.downloadUrl });
  return { PdfViewer, default: PdfViewer };
});
vi.mock('@/components/folder-picker-dialog', () => ({
  FolderPickerDialog: (p: { open: boolean; onSelect: (id: string | null, name: string) => void; onClose: () => void }) =>
    p.open
      ? createElement('button', { 'data-testid': 'pick-dest', onClick: () => { p.onSelect('fld_dest', 'Dest'); p.onClose(); } }, 'pick')
      : null,
}));

const { FileViewer } = await import('./file-viewer');
const { useWorkspace } = await import('@/stores/workspace');
const { toast } = await import('@/lib/toast');

// The whole viewer is mounted for real, several times in one test.
vi.setConfig({ testTimeout: 30_000 });

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  useWorkspace.setState({ activeId: 'ws_1' });
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
function unmount() {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
}
afterEach(() => { unmount(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

let inFlight = 0;
/** Does something, then waits for the requests it started and all that follows from their answers. */
async function settle(action: () => void) {
  await act(async () => { action(); });
  for (let quiet = 0; quiet < 4;) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    quiet = inFlight === 0 ? quiet + 1 : 0;
  }
}

type Entry = { name: string; bytes: string };
const DRAFT: Entry[] = [
  { name: 'docs/a.txt', bytes: 'a of the draft' },
  { name: 'docs/contract-draft.txt', bytes: 'the old draft' },
  { name: 'draft.pdf', bytes: '%PDF draft' },
];
const SIGNED: Entry[] = [
  { name: 'docs/a.txt', bytes: 'a of the signed one' },
  { name: 'docs/contract-signed.txt', bytes: 'the signed contract' },
  { name: 'signed.pdf', bytes: '%PDF signed' },
];

/** One stored zip with several versions, answering like the API does. */
function fakeServer({ lockToken = null as string | null } = {}) {
  const versions: { n: number; zip: Entry[] }[] = [{ n: 1, zip: DRAFT }, { n: 2, zip: SIGNED }];
  const gone = new Set<number>();
  const log: string[] = [];
  const stored: Entry[] = [];
  // GET answers of the list carry max-age=3600: a browser keeps them by URL.
  const httpCache = new Map<string, string>();
  const hooks = { onSave: null as null | ((count: number) => void), versionsDown: false };

  const answer = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const refuse = (error: string, status: number) => answer({ ok: false, error }, status);
  const newest = () => versions[versions.length - 1]!;

  const fetchFake: Fetch = async (input, init) => {
    const u = new URL(String(input), 'https://api.test');
    const path = u.pathname + u.search;
    const method = init?.method ?? 'GET';
    if (method === 'GET' && httpCache.has(path)) return new Response(httpCache.get(path)!, { status: 200 });
    log.push(`${method} ${path}`);
    if (!u.pathname.startsWith('/api/files/f1')) {
      if (u.pathname === '/api/folders/batch') {
        const { folders } = JSON.parse(String(init!.body)) as { folders: { name: string; parent_id: string | null }[] };
        return answer({ ok: true, folders: folders.map((f) => ({ ...f, id: `fld_${f.name}` })) });
      }
      // The file beside the zip, with three versions of its own.
      if (u.pathname === '/api/files/f0/versions') {
        return answer({ ok: true, current_version: 3, versions: [3, 2, 1].map((n) => ({ version_number: n, size_bytes: 10, created_at: n, uploader_name: null })) });
      }
      return answer({ ok: true });
    }
    if (lockToken && u.searchParams.get('ut') !== lockToken) {
      return refuse('This file is locked. Enter the lock password to access it.', 403);
    }
    if (u.pathname.endsWith('/versions/restore')) {
      const { version_number } = JSON.parse(String(init!.body)) as { version_number: number };
      versions.push({ n: newest().n + 1, zip: versions.find((v) => v.n === version_number)!.zip });
      return answer({ ok: true, version: newest().n, restored_from: version_number });
    }
    if (u.pathname.endsWith('/versions')) {
      if (hooks.versionsDown) return refuse('Something went wrong', 500);
      return answer({
        ok: true, current_version: newest().n,
        versions: [...versions].reverse().map((v) => ({ version_number: v.n, size_bytes: 10, created_at: v.n, uploader_name: null })),
      });
    }
    if (u.pathname.includes('/archive')) {
      const asked = u.searchParams.get('version');
      const from = asked ? versions.find((v) => v.n === Number(asked) && !gone.has(v.n)) : newest();
      if (!from) return refuse('Version not found', 404);
      if (u.pathname.endsWith('/archive')) {
        const body = JSON.stringify({
          kind: 'zip', archiveSize: 10, totalEntries: from.zip.length, truncated: false,
          entries: from.zip.map((e, i) => ({ i, name: e.name, size: e.bytes.length, csize: e.bytes.length, method: 0, dir: false, encrypted: false, mtime: null })),
        });
        httpCache.set(path, body);
        return new Response(body, { status: 200 });
      }
      if (u.pathname.endsWith('/archive/entry')) return new Response(from.zip[Number(u.searchParams.get('i'))]!.bytes, { status: 200 });
      if (u.pathname.endsWith('/archive/save')) {
        const { i, name } = JSON.parse(String(init!.body)) as { i: number; name: string };
        const bytes = from.zip[i]!.bytes;
        stored.push({ name, bytes });
        hooks.onSave?.(stored.length);
        return answer({ ok: true, file_id: `new_${stored.length}`, name, size_bytes: bytes.length }, 201);
      }
    }
    return answer({ ok: true });
  };
  /** Somebody else, a sync client or this person in another tab uploads the zip again. */
  const upload = (zip: Entry[]) => { versions.push({ n: newest().n + 1, zip }); };
  const archiveRequests = () => log.filter((l) => l.includes('/archive'));
  return { fetchFake, log, stored, versions, gone, hooks, upload, archiveRequests };
}

function row(over: Record<string, unknown> = {}) {
  return {
    id: 'f1', name: 'bundle.zip', size_bytes: 512, mime_type: 'application/zip', extension: 'zip', region: 'weur',
    created_at: 1, updated_at: 1, current_version: 2, lock_mode: 'none', is_hidden: 0, uploaded_by: 'u1',
    uploader_name: 'User', share_count: 0, comment_count: 0, is_synced: 0, ...over,
  };
}

const viewer = (file: ReturnType<typeof row>, props: Record<string, unknown>) =>
  createElement(FileViewer, {
    file, files: [file], workspaceId: 'ws_1', initialTab: 'versions',
    onClose: () => {}, onNavigate: () => {}, onRefresh: () => {}, ...props,
  } as never);

type Fetch = (input: string | URL, init?: RequestInit) => Promise<Response>;
async function open(fetchFake: Fetch, file = row(), props: Record<string, unknown> = {}) {
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    inFlight++;
    try { return await fetchFake(input, init); } finally { inFlight--; }
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await settle(() => root!.render(viewer(file, props)));
}

const q = (sel: string) => document.querySelector<HTMLElement>(sel);
async function click(el: Element | null | undefined) {
  expect(el).toBeTruthy();
  await settle(() => (el as HTMLElement).click());
}
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
/** The contract's name in the list, not in a message left by an earlier save. */
const shown = () => /contract-\w+\.txt/.exec(q('[aria-label="Archive contents"]')?.textContent ?? '')?.[0];
const openDocs = () => click(q('[data-testid="archive-dir-docs"]'));

/** Saves entry 1 (the contract) out of the folder that is on show. */
async function saveContract() {
  await openDocs();
  const name = shown();
  await click(q('[data-testid="archive-entry-1"]'));
  await click(q('[data-testid="archive-save-entry"]'));
  await click(q('[data-testid="pick-dest"]'));
  return name;
}
const bytesOf = (zip: Entry[], name: string | undefined) => zip.find((e) => e.name.endsWith(`/${name}`))?.bytes;
const GONE = 'This version no longer exists. Open the file again to see the newest one.';

describe('an archive and the version it is read from', () => {
  it('opened again after a new upload, a save stores the file that is on show', async () => {
    const s = fakeServer();
    await open(s.fetchFake);
    unmount();
    s.upload(DRAFT);
    // The browser still holds the first list. The row is from a listing made before the upload.
    await open(s.fetchFake);
    const name = await saveContract();
    expect(name).toBe('contract-draft.txt');
    expect(s.stored).toEqual([{ name, bytes: bytesOf(DRAFT, name) }]);
  });

  it('after Restore it shows the restored version, and saves from that one', async () => {
    const s = fakeServer();
    await open(s.fetchFake);
    await click(button('Restore'));
    const name = await saveContract();
    expect(name).toBe('contract-draft.txt');
    expect(s.stored).toEqual([{ name, bytes: bytesOf(DRAFT, name) }]);
  });

  it('shows the restored version even when the version list cannot be read again', async () => {
    const s = fakeServer();
    // The page behind the viewer reads its listing again and hands over the new row.
    const onRefresh = () => {
      const fresh = row({ current_version: s.versions.at(-1)!.n });
      root!.render(viewer(fresh, { onRefresh }));
    };
    await open(s.fetchFake, row(), { onRefresh });
    s.hooks.versionsDown = true;
    await click(button('Restore'));
    const name = await saveContract();
    expect(name).toBe('contract-draft.txt');
    expect(s.stored).toEqual([{ name, bytes: bytesOf(DRAFT, name) }]);
  });

  it('a new version that lands while the archive is open does not change what a save stores', async () => {
    const s = fakeServer();
    await open(s.fetchFake);
    s.upload(DRAFT);
    const name = await saveContract();
    expect(name).toBe('contract-signed.txt');
    expect(s.stored).toEqual([{ name, bytes: bytesOf(SIGNED, name) }]);
  });

  it('a folder save stays with one version from its first file to its last', async () => {
    const s = fakeServer();
    await open(s.fetchFake);
    s.hooks.onSave = (count) => { if (count === 1) s.upload(DRAFT); };
    await click(q('[data-testid="archive-save-all"]'));
    await click(q('[data-testid="pick-dest"]'));
    expect(s.stored).toEqual(SIGNED.map((e) => ({ name: e.name.split('/').pop(), bytes: e.bytes })));
  });

  // The viewer stays open while the person steps through a folder, and the
  // version list of the next file takes a moment.
  it.each([
    ['its newest version', 0],
    ['an older version', 2],
  ])('reached from another file that showed %s, it is still read at its own', async (_what, stepsBack) => {
    const s = fakeServer();
    await open(s.fetchFake, row({ id: 'f0', name: 'other.bin', mime_type: 'application/octet-stream', extension: 'bin', current_version: 3 }));
    for (let i = 0; i < stepsBack; i++) {
      await settle(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' })); });
    }
    await settle(() => root!.render(viewer(row(), {})));
    expect(s.archiveRequests()).toEqual(['GET /api/files/f1/archive?version=2']);
    const name = await saveContract();
    expect(name).toBe('contract-signed.txt');
    expect(s.stored).toEqual([{ name, bytes: bytesOf(SIGNED, name) }]);
  });

  it('names the version in every request, also for the newest one', async () => {
    const s = fakeServer();
    await open(s.fetchFake);
    await openDocs();
    await click(q('[data-testid="archive-entry-1"]'));
    expect(document.body.textContent).toContain('the signed contract');
    const downloads = () => [...document.querySelectorAll<HTMLAnchorElement>('a[href*="/archive/entry"]')].map((a) => a.href);
    expect(downloads()).toHaveLength(1);
    expect(downloads()[0]).toMatch(/[?&]dl=1&version=2$/);
    await click(q('[data-testid="archive-save-entry"]'));
    await click(q('[data-testid="pick-dest"]'));
    await click(q('[data-testid="archive-save-dir-docs"]'));
    await click(q('[data-testid="pick-dest"]'));
    await click(q('[data-testid="archive-save-all"]'));
    await click(q('[data-testid="pick-dest"]'));
    await click(q('[data-testid="archive-entry-2"]'));
    expect(q('[data-testid="pdf"]')!.dataset.raw).toMatch(/[?&]version=2$/);
    expect(q('[data-testid="pdf"]')!.dataset.download).toMatch(/[?&]version=2$/);

    // 1 list, 1 preview, 1 single save, 2 of the folder, 3 of everything.
    expect(s.archiveRequests()).toHaveLength(8);
    expect(s.archiveRequests().filter((l) => !/[?&]version=2(&|$)/.test(l))).toEqual([]);
  });

  it('the number from the listing serves when the version list cannot be read', async () => {
    const s = fakeServer();
    s.hooks.versionsDown = true;
    await open(s.fetchFake);
    s.upload(DRAFT);
    const name = await saveContract();
    expect(name).toBe('contract-signed.txt');
    expect(s.stored).toEqual([{ name, bytes: bytesOf(SIGNED, name) }]);
  });

  it('a version that is gone stops the folder save and says so', async () => {
    const s = fakeServer();
    const said = vi.spyOn(toast, 'error');
    await open(s.fetchFake);
    // Old versions are removed when a file has too many of them.
    s.hooks.onSave = () => { s.upload(DRAFT); s.gone.add(2); };
    await click(q('[data-testid="archive-save-all"]'));
    await click(q('[data-testid="pick-dest"]'));
    expect(s.stored).toEqual([{ name: 'a.txt', bytes: 'a of the signed one' }]);
    expect(said).toHaveBeenCalledTimes(1);
    expect(said.mock.calls[0]).toEqual(['Saved 1 file, 2 failed', `docs/contract-signed.txt: ${GONE}`]);
    // One refusal is the answer for all that are left.
    expect(s.log.filter((l) => l.includes('/archive/save'))).toHaveLength(2);
  });

  it('saving one file out of a version that is gone stores nothing and says why', async () => {
    const s = fakeServer();
    const said = vi.spyOn(toast, 'error');
    await open(s.fetchFake);
    s.upload(DRAFT);
    s.gone.add(2);
    await saveContract();
    expect(s.stored).toEqual([]);
    expect(said.mock.calls).toEqual([['Could not save this file', GONE]]);
  });

  it('an older version that is gone says so in place of its list, and offers no download of it', async () => {
    const s = fakeServer();
    await open(s.fetchFake);
    s.gone.add(1);
    // Down puts the next older version on show.
    await settle(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' })); });
    expect(s.archiveRequests()).toEqual(['GET /api/files/f1/archive?version=2', 'GET /api/files/f1/archive?version=1']);
    expect(container!.textContent).toContain(GONE);
    expect(container!.textContent).not.toContain('Download the file');
  });
});

describe('a locked archive opened with its password', () => {
  const locked = () => row({ lock_mode: 'full_lock' });

  it('lists, previews, downloads and saves with the unlock token', async () => {
    const s = fakeServer({ lockToken: 'tok/1+2' });
    await open(s.fetchFake, locked(), { unlockToken: 'tok/1+2' });
    const name = await saveContract();
    expect(name).toBe('contract-signed.txt');
    expect(document.body.textContent).toContain('the signed contract');
    expect(s.stored).toEqual([{ name, bytes: bytesOf(SIGNED, name) }]);
    const download = q('a[href*="/archive/entry"]') as HTMLAnchorElement;
    expect(new URL(download.href).searchParams.get('ut')).toBe('tok/1+2');
    await click(q('[data-testid="archive-entry-2"]'));
    for (const url of [q('[data-testid="pdf"]')!.dataset.raw!, q('[data-testid="pdf"]')!.dataset.download!]) {
      expect(new URL(url, 'https://api.test').searchParams.get('ut')).toBe('tok/1+2');
    }
    await click(q('[data-testid="archive-save-all"]'));
    await click(q('[data-testid="pick-dest"]'));
    expect(s.stored).toHaveLength(4);
  });

  it('the download offered when it cannot be listed carries the token too', async () => {
    const s = fakeServer({ lockToken: 'tok' });
    await open(async (input, init) => {
      if (String(input).includes('/archive')) return new Response(JSON.stringify({ ok: false, error: 'This archive is damaged.' }), { status: 422 });
      return s.fetchFake(input, init);
    }, locked(), { unlockToken: 'tok' });
    const link = [...document.querySelectorAll<HTMLAnchorElement>('a[href*="/download"]')].find((a) => a.textContent?.includes('Download the file'));
    expect(link).toBeTruthy();
    expect(new URL(link!.href).searchParams.get('ut')).toBe('tok');
  });
});
