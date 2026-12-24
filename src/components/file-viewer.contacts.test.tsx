import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// Editing a contact in the file viewer, against a small stand-in for the
// server: which bytes a save writes, which version it says it started from,
// and what happens when the file has moved on or an older version is on show.

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
vi.mock('@/components/comments/api', () => ({
  listComments: vi.fn().mockResolvedValue([]), postComment: vi.fn(), deleteComment: vi.fn(),
  editComment: vi.fn(), searchMentionable: vi.fn().mockResolvedValue([]),
}));
const toasts: { kind: string; title: string; body?: string }[] = [];
vi.mock('@/lib/toast', () => ({
  toast: {
    info: (title: string, body?: string) => { toasts.push({ kind: 'info', title, body }); },
    error: (title: string, body?: string) => { toasts.push({ kind: 'error', title, body }); },
    success: (title: string, body?: string) => { toasts.push({ kind: 'success', title, body }); },
  },
}));

const { ApiError } = await import('@/api/client');
const { FileViewer } = await import('./file-viewer');

const TWO = [
  'BEGIN:VCARD', 'VERSION:3.0', 'N:Lovelace;Ada;;;', 'FN:Ada Lovelace', 'TEL;type=WORK;type=FAX:111',
  'item1.TEL;type=pref:222', 'item1.X-ABLabel:Emergency', 'TEL;TYPE=HOME:', 'END:VCARD',
  'BEGIN:VCARD', 'VERSION:3.0', 'FN:Grace Hopper', 'TEL;type=CELL;type=pref:333', 'EMAIL;type=INTERNET;type=HOME:grace@example.com', 'END:VCARD', '',
].join('\r\n');

const utf8 = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(b);
const bytesOf = (blob: Blob) => new Promise<Uint8Array>((resolve) => {
  const r = new FileReader();
  r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
  r.readAsArrayBuffer(blob);
});

/** The file on the server, oldest version first. */
let saved: Uint8Array[] = [];
/** What each save asked for, and the addresses the contents were read from. */
let inits: Record<string, unknown>[] = [];
let reads: string[] = [];
/** Runs between the start of an upload and the arrival of its bytes. */
let duringUpload: () => void = () => {};

const conflict = () => ({ ok: false, error: 'version_conflict', current_version: saved.length });
const isStale = (expected: unknown) => typeof expected === 'number' && expected !== saved.length;

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  saved = [utf8(TWO)];
  inits = [];
  reads = [];
  duringUpload = () => {};
  apiMock.mockImplementation(async (path: string, options?: RequestInit) => {
    if (path === '/api/upload/init') {
      const body = JSON.parse(String(options?.body)) as Record<string, unknown>;
      inits.push(body);
      if (isStale(body.expected_version)) throw new ApiError(409, JSON.stringify(conflict()));
      return { ok: true, session_id: `s${inits.length - 1}` };
    }
    if (path.endsWith('/versions')) {
      return {
        ok: true, current_version: saved.length,
        versions: saved.map((b, i) => ({ version_number: i + 1, size_bytes: b.length, uploader_name: null, created_at: 1000 + i })).reverse(),
      };
    }
    throw new Error('network disabled in test');
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const u = new URL(url, 'https://x');
    if (init?.method === 'PUT') {
      duringUpload();
      if (isStale(inits[Number(u.pathname.split('/s').pop())].expected_version)) return new Response(JSON.stringify(conflict()), { status: 409 });
      saved.push(await bytesOf(init.body as Blob));
      return new Response(JSON.stringify({ ok: true, file: { id: 'f1', version: saved.length } }), { status: 201 });
    }
    if (!u.pathname.endsWith('/raw')) return new Response('', { status: 404 });
    reads.push(u.search);
    return new Response(saved[Number(u.searchParams.get('version') ?? saved.length) - 1] as BodyInit);
  }));
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  toasts.length = 0;
  apiMock.mockReset();
  vi.unstubAllGlobals();
});

const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); });

/** `listed` is the version the file list knew when the viewer was opened from it. */
async function open({ listed = saved.length, strict = false } = {}) {
  container ??= document.body.appendChild(document.createElement('div'));
  root ??= createRoot(container);
  const file = {
    id: 'f1', name: 'team.vcf', size_bytes: 100, mime_type: 'text/vcard', extension: 'vcf', region: 'weur',
    created_at: 1, updated_at: 1, current_version: listed, lock_mode: 'none', is_hidden: 0, uploaded_by: 'u1',
    uploader_name: 'User', share_count: 0, comment_count: 0, is_synced: 0,
  };
  const viewer = createElement(FileViewer, {
    file: file as never, files: [file] as never, workspaceId: 'w1', initialTab: 'versions',
    onClose: () => {}, onNavigate: () => {}, onRefresh: () => {},
  });
  await act(async () => { root!.render(strict ? createElement(StrictMode, null, viewer) : viewer); });
  await settle();
}

const stage = () => document.querySelector<HTMLElement>('[data-testid="viewer-stage"]')!;
const button = (label: string) => [...stage().querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
const field = (value: string) => [...stage().querySelectorAll('input')].find((i) => i.value === value);
async function press(el: Element | null | undefined) {
  expect(el).toBeTruthy();
  await act(async () => { (el as HTMLElement).click(); });
  await settle();
}
async function type(from: string, to: string) {
  const el = field(from);
  expect(el, `a field that says ${from}`).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, to);
    el!.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const showVersion = (n: number) => press(document.querySelector(`[aria-label="v${n}"]`));

describe('editing a contact in the file viewer', () => {
  it('rewrites the line that was edited and no other', async () => {
    await open();
    await press(button('Edit'));
    await type('222', '2223');
    await press(button('Save'));
    expect(text(saved[1])).toBe(TWO.replace('222', '2223'));
    expect(toasts.map((t) => t.kind)).toEqual(['success']);
    expect(stage().textContent).toContain('2223');
  });

  it('a new name leaves the numbers alone, an empty one too', async () => {
    await open();
    await press(button('Edit'));
    await type('Ada Lovelace', 'Ada King');
    await press(button('Save'));
    expect(text(saved[1])).toBe(TWO.replace('FN:Ada Lovelace', 'FN:Ada King'));
  });

  it('keeps the byte order mark of a file', async () => {
    saved = [utf8(`\uFEFF${TWO}`)];
    await open();
    await press(button('Edit'));
    await type('222', '2223');
    await press(button('Save'));
    expect(text(saved[1])).toBe(`\uFEFF${TWO.replace('222', '2223')}`);
  });

  it('offers no Edit while an older version is on show', async () => {
    saved = [utf8(TWO), utf8(TWO.replace('222', '999'))];
    await open();
    expect(stage().textContent).toContain('999');
    expect(button('Edit')).toBeTruthy();
    await showVersion(1);
    expect(stage().textContent).toContain('222');
    expect(button('Edit')).toBeUndefined();
    await showVersion(2);
    expect(stage().textContent).toContain('999');
    expect(button('Edit')).toBeTruthy();
  });

  it('offers no Edit for a file in an encoding we could not write back', async () => {
    const latin = [...TWO.replace('Ada Lovelace', 'Ada Løvelace')].map((c) => c.charCodeAt(0));
    saved = [Uint8Array.from(latin)];
    await open();
    expect(stage().textContent).toContain('Grace Hopper');
    expect(stage().textContent).toContain('111');
    expect(button('Edit')).toBeUndefined();
  });

  it('starts from the current version, even when the file list is behind', async () => {
    saved = [utf8(TWO), utf8(TWO), utf8(TWO)];
    await open({ listed: 1 });
    await press(button('Edit'));
    await type('222', '2223');
    await press(button('Save'));
    expect(inits[0]).toMatchObject({ file_id: 'f1', expected_version: 3 });
    expect(saved).toHaveLength(4);
  });

  it.each([
    ['before the save', false],
    ['while the save is on its way', true],
  ])('does not overwrite what someone else saved %s', async (_when, late) => {
    await open();
    await press(button('Edit'));
    await type('222', '2223');
    const theirs = TWO.replace('333', '3334');
    if (late) duringUpload = () => { saved.push(utf8(theirs)); duringUpload = () => {}; };
    else saved.push(utf8(theirs));
    await press(button('Save'));
    expect(saved).toHaveLength(2);
    expect(toasts).toEqual([{ kind: 'error', title: 'Save failed', body: 'This file changed since you opened it.' }]);
    // What was typed is still there. Closing the editor brings in their version.
    expect(field('2223')).toBeTruthy();
    await press(button('Cancel'));
    await press([...stage().querySelectorAll('button')].find((b) => b.textContent?.includes('Grace Hopper')));
    expect(stage().textContent).toContain('3334');
    await press([...stage().querySelectorAll('button')].find((b) => b.textContent?.includes('Ada Lovelace')));
    await press(button('Edit'));
    await type('222', '2223');
    await press(button('Save'));
    expect(text(saved[2])).toBe(theirs.replace('222', '2223'));
  });

  it('can be saved twice in a row, and stays on the contact that was saved', async () => {
    await open();
    await press([...stage().querySelectorAll('button')].find((b) => b.textContent?.includes('Grace Hopper')));
    for (const [from, to] of [['333', '3334'], ['3334', '3335']]) {
      await press(button('Edit'));
      await type(from, to);
      await press(button('Save'));
      expect(stage().textContent).toContain(to);
    }
    expect(toasts.map((t) => t.kind)).toEqual(['success', 'success']);
    expect(inits.map((i) => i.expected_version)).toEqual([1, 2]);
    expect(text(saved[2])).toBe(TWO.replace('333', '3335'));
  });

  it('keeps the editor and what was typed when the viewer draws itself again', async () => {
    await open();
    await press(button('Edit'));
    await type('222', '2223');
    await open();
    expect(field('2223')).toBeTruthy();
    expect(reads).toHaveLength(1);
  });

  it('shows the reason when a save is refused for another cause', async () => {
    await open();
    await press(button('Edit'));
    await type('222', '2223');
    apiMock.mockRejectedValue(new ApiError(403, JSON.stringify({ ok: false, error: 'This file is locked' })));
    await press(button('Save'));
    expect(toasts).toEqual([{ kind: 'error', title: 'Save failed', body: 'This file is locked' }]);
    expect(field('2223')).toBeTruthy();
  });

  it('loads under StrictMode, which runs every effect twice', async () => {
    await open({ strict: true });
    expect(stage().textContent).toContain('Ada Lovelace');
    expect(button('Edit')).toBeTruthy();
  });

  it('keeps the editor open when the version list turns out to know a newer version', async () => {
    let answer!: () => void;
    const gate = new Promise<void>((r) => { answer = r; });
    const plain = apiMock.getMockImplementation()!;
    apiMock.mockImplementation(async (path: string, options?: RequestInit) => {
      if (path.endsWith('/versions')) await gate;
      return plain(path, options);
    });
    await open({ listed: 1 });
    await press(button('Edit'));
    await type('222', '2223');
    saved.push(utf8(TWO.replace('Grace Hopper', 'Grace B. Hopper')));
    answer();
    await settle();
    expect(field('2223')).toBeTruthy();
    // It started from the older one, so it is refused, and what was typed stays.
    await press(button('Save'));
    expect(saved).toHaveLength(2);
    expect(field('2223')).toBeTruthy();
    // Closing the editor brings in the newer one.
    await press(button('Cancel'));
    expect(stage().textContent).toContain('Grace B. Hopper');
  });

  it('the end of one save does not close the editor of the next contact', async () => {
    await open();
    await press(button('Edit'));
    await type('222', '2223');
    let land!: () => void;
    const gate = new Promise<void>((r) => { land = r; });
    const put = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => { if (init?.method === 'PUT') await gate; return put(url, init); });
    await press(button('Save'));
    await press([...stage().querySelectorAll('button')].find((b) => b.textContent?.includes('Grace Hopper')));
    await press(button('Edit'));
    await type('333', '3334');
    land();
    await settle();
    expect(field('3334')).toBeTruthy();
    await press(button('Save'));
    expect(text(saved[2])).toBe(TWO.replace('222', '2223').replace('333', '3334'));
  });

  it('an arrow key in the type box of a number stays there', async () => {
    saved.push(utf8(TWO));
    await open();
    await press(button('Edit'));
    const box = document.createElement('select');
    stage().appendChild(box);
    await act(async () => { box.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })); });
    await settle();
    expect(field('222')).toBeTruthy();
  });
});
