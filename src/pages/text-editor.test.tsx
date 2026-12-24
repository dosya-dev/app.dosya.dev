// The Markdown/text editor page, driven with a mocked API, a stubbed fetch
// (the raw text) and a textarea standing in for
// CodeMirror (jsdom cannot lay it out). A data router, as in the app, so the
// leave guard (useBlocker) is the real one.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom';

const { apiMock, toast } = vi.hoisted(() => ({
  apiMock: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, API_BASE: 'https://api.example.com', api: (...args: unknown[]) => apiMock(...args) };
});
vi.mock('@/lib/toast', () => ({ toast }));
vi.mock('@/components/md-editor/code-editor', async () => {
  const React = await import('react');
  const { formatMarkdown } = await import('@/lib/md-format');
  type Handle = import('@/components/md-editor/code-editor').EditorHandle;
  type Props = import('@/components/md-editor/code-editor').CodeEditorProps;
  function CodeEditor({ ref, initialText, label, phrases, onChange }: Props) {
    const ta = React.useRef<HTMLTextAreaElement>(null);
    // The find bar, as far as the page can see it: open (on which field) or not.
    const [find, setFind] = React.useState<'search' | 'replace' | null>(null);
    const findRef = React.useRef(find);
    findRef.current = find;
    React.useImperativeHandle(ref as React.Ref<Handle>, () => ({
      openSearch: (opts) => setFind(opts?.replace ? 'replace' : 'search'),
      closeSearch: () => {
        if (!findRef.current) return false;
        findRef.current = null;
        setFind(null);
        return true;
      },
      searchOpen: () => findRef.current !== null,
      getText: () => ta.current!.value,
      setText: (text: string) => { ta.current!.value = text; onChange(text); },
      format: (kind) => {
        const el = ta.current!;
        const edit = formatMarkdown(el.value, el.selectionStart, el.selectionEnd, kind);
        let out = el.value;
        for (const c of [...edit.changes].sort((a, b) => b.from - a.from)) out = out.slice(0, c.from) + c.insert + out.slice(c.to);
        el.value = out;
        onChange(out);
      },
      focus: () => ta.current?.focus(),
      scroller: () => ta.current,
    }));
    return (
      <>
        {find && <div data-testid="find-panel" data-field={find}>{phrases?.Find}|{phrases?.['replace all']}|{phrases?.close}</div>}
        <textarea data-testid="code-editor" aria-label={label} ref={ta} defaultValue={initialText} onChange={(e) => onChange(e.target.value)} />
      </>
    );
  }
  return { CodeEditor };
});

const { default: TextEditorPage } = await import('./text-editor');
const { ApiError } = await import('@/api/client');
const { saveDraft } = await import('@/lib/text-drafts');
const { useSession } = await import('@/stores/session');

type FileRow = {
  id: string; name: string; size_bytes: number; mime_type: string; lock_mode: string;
  current_version: number; updated_at: number; workspace_id: string; folder_id: string | null;
};
const NOW_SEC = Math.floor(Date.now() / 1000);
let file: FileRow;
let body: string;
/** What GET /api/files/:id answers at save time (the conflict check). */
let latest: FileRow | null;
/** Names the folder already holds (the copy-name check). */
let taken: string[];
/** Names it holds without the listing saying so. */
let unlisted: string[];
/** Files of those names that an upload was stored over. */
let replaced: string[];
/** The id a save's upload answers with. */
let savedId: string;
/** What the upload door throws instead of taking a save. */
let refused: Error | null;
/** What a save waits for before it answers. */
let saveGate: Promise<void>;
/** Who GET /api/me says is signed in. */
let me: () => Promise<Response>;
const signedInAs = (id: string) => async () => new Response(JSON.stringify({ ok: true, user: { id } }), { status: 200 });
const fetchMock = vi.fn();

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  localStorage.clear();
  file = {
    id: 'f1', name: 'plan.md', size_bytes: 40, mime_type: 'text/markdown', lock_mode: 'none',
    current_version: 3, updated_at: NOW_SEC - 120, workspace_id: 'ws1', folder_id: 'd1',
  };
  body = '# Q4 launch plan\n\nShip it.';
  latest = null;
  taken = [];
  unlisted = [];
  replaced = [];
  savedId = 'f1';
  refused = null;
  saveGate = Promise.resolve();
  me = signedInAs('u1');
  useSession.setState({ user: null });
  let opened = false;
  apiMock.mockReset();
  apiMock.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === '/api/files/f1') {
      if (opened && latest) return { ok: true, file: latest };
      opened = true;
      return { ok: true, file };
    }
    if (path.startsWith('/api/files/f1/versions')) {
      return { ok: true, versions: [{ version_number: 4, uploader_name: 'Ada', created_at: NOW_SEC - 60, size_bytes: 1 }] };
    }
    if (path.startsWith('/api/files?')) {
      const q = new URL(`https://x${path}`).searchParams.get('q');
      if (q) return { ok: true, files: taken.filter((n) => n === q).map((name) => ({ name })), folders: [] };
      return { ok: true, files: [], folders: [], breadcrumbs: [{ id: 'd1', name: 'Notes' }] };
    }
    if (path.startsWith('/api/upload/file?')) {
      await saveGate;
      if (refused) throw refused;
      const q = new URL(`https://x${path}`).searchParams;
      const name = q.get('file_name')!;
      if (!q.has('file_id') && unlisted.includes(name)) {
        // The answer for a file the person can see, and for one they cannot.
        if (q.get('expected_version') === '0') {
          throw new ApiError(409, JSON.stringify(unlisted.indexOf(name) === 0
            ? { ok: false, error: 'version_conflict', current_version: 2 }
            : { ok: false, error: 'A file with this name already exists in this folder', code: 'name_conflict' }));
        }
        replaced.push(name);
      }
      // A save moves the server's file on, as the real one does - by the
      // server's clock, which is never quite the browser's.
      if (savedId === 'f1') file = { ...file, current_version: file.current_version + 1, updated_at: NOW_SEC - 5 };
      return { ok: true, file: { id: savedId, version: savedId === 'f1' ? file.current_version : 1 } };
    }
    throw new Error(`unexpected api ${path}`);
  });
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) => (url.endsWith('/api/me') ? me() : { ok: true, text: async () => body }));
  vi.stubGlobal('fetch', fetchMock);
  toast.success.mockClear();
  toast.error.mockClear();
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  vi.unstubAllGlobals();
});

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname + loc.search}</div>;
}

async function flush() {
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

async function render(id = 'f1', state?: unknown) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const router = createMemoryRouter([
    { path: '/text-editor/:fileId', element: <><TextEditorPage /><Where /></> },
    { path: '/files', element: <Where /> },
    { path: '/start', element: <Where /> },
  ], { initialEntries: state ? ['/start', { pathname: `/text-editor/${id}`, state }] : [`/text-editor/${id}`], initialIndex: state ? 1 : 0 });
  await act(async () => { root!.render(<RouterProvider router={router} />); });
  await flush();
}

const editor = () => document.querySelector<HTMLTextAreaElement>('[data-testid="code-editor"]');
const where = () => document.querySelector('[data-testid="where"]')?.textContent;
const text = () => document.body.textContent ?? '';
const button = (name: string) =>
  Array.from(document.querySelectorAll('button')).find((b) => b.getAttribute('aria-label') === name || b.textContent?.trim() === name);
const dot = () => document.querySelector('[data-testid="unsaved-dot"]');
/** The saves that reached the upload door: what the address says, and the request. */
const uploads = () => apiMock.mock.calls
  .filter(([p]) => String(p).startsWith('/api/upload/'))
  .map(([p, init]) => ({ query: Object.fromEntries(new URL(`https://x${p}`).searchParams), init: init as RequestInit }));

function type(value: string) {
  const el = editor()!;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
/** jsdom's Blob has no text(). */
function readBlob(b: Blob): Promise<string> {
  return new Promise((resolve) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result as string);
    fr.readAsText(b);
  });
}
async function click(el: Element | null | undefined) {
  expect(el).toBeTruthy();
  await act(async () => { (el as HTMLElement).click(); });
}
function key(init: KeyboardEventInit, target: EventTarget = editor() ?? window) {
  const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => { target.dispatchEvent(ev); });
  return ev;
}

describe('TextEditorPage', () => {
  it('loads the file into the editor with breadcrumb and status, never from a stale cache', async () => {
    await render();
    expect(editor()?.value).toBe(body);
    expect(fetchMock).toHaveBeenCalledWith('https://api.example.com/api/files/f1/raw', expect.objectContaining({ credentials: 'include', cache: 'no-cache' }));
    const crumbs = document.querySelector('[data-testid="editor-breadcrumb"]')!.textContent;
    expect(crumbs).toContain('Files');
    expect(crumbs).toContain('Notes');
    expect(crumbs).toContain('plan.md');
    expect(text()).toContain('Markdown');
    expect(text()).toContain('5 words');
    expect(text()).toContain('Ln 1, Col 1');
    expect(text()).toContain('v3 saved 2m ago');
    expect(dot()).toBeNull();
    expect(text()).not.toContain('Unsaved changes');
    // Split view: source and preview side by side.
    expect(document.querySelector('[data-testid="md-preview"] h1')?.textContent).toBe('Q4 launch plan');
  });

  // jsdom has no layout, so this asserts the classes: a crumb that may not
  // shrink pushes the file name out of the header, and one without a limit
  // leaves it a letter or two.
  it('cuts the folder in the breadcrumb, not the link in front of it or the file name', async () => {
    await render();
    const [files, folder] = document.querySelectorAll('[data-testid="editor-breadcrumb"] button');
    expect(files.textContent).toBe('Files');
    expect(files.className).toContain('shrink-0');
    expect(folder.textContent).toBe('Notes');
    expect(folder.className).toContain('truncate');
    expect(folder.className).toContain('max-w-1/2');
    expect(folder.className).not.toContain('shrink-0');
    expect(folder.getAttribute('title')).toBe('Notes');
  });

  it('typing marks the file as changed', async () => {
    await render();
    type(body + ' Now.');
    expect(dot()).not.toBeNull();
    expect(text()).toContain('Unsaved changes');
    type(body); // back to what is saved
    expect(dot()).toBeNull();
  });

  it('Cmd+S uploads a new version of the same file (file_id) and clears the changed state', async () => {
    await render();
    type('# Q4\n\nNew text');
    const ev = key({ key: 's', metaKey: true });
    expect(ev.defaultPrevented).toBe(true); // never the browser's "Save page as"
    await flush();
    expect(uploads()).toEqual([{
      query: { workspace_id: 'ws1', file_id: 'f1', file_name: 'plan.md' },
      init: { method: 'PUT', headers: { 'Content-Type': 'text/markdown' }, body: expect.any(Blob) },
    }]);
    expect(await readBlob(uploads()[0].init.body as Blob)).toBe('# Q4\n\nNew text');
    expect(toast.success).toHaveBeenCalledWith('Saved as a new version');
    expect(dot()).toBeNull();
    expect(text()).toContain('v4 saved just now');
  });

  it('Ctrl+S works too, and the Save button', async () => {
    await render();
    type('x');
    key({ key: 's', ctrlKey: true });
    await flush();
    expect(uploads()).toHaveLength(1);
    type('y');
    await click(button('Save'));
    await flush();
    expect(uploads()).toHaveLength(2);
  });

  it('one save after another asks nothing: the version it just wrote is its own', async () => {
    await render();
    for (const words of ['one', 'two']) {
      type(words);
      key({ key: 's', metaKey: true });
      await flush();
      expect(document.querySelector('[data-testid="conflict-dialog"]')).toBeNull();
    }
    expect(uploads()).toHaveLength(2);
    expect(text()).toContain('v5 saved just now');
  });

  it("the next save does not take the person's own last one for somebody else's", async () => {
    await render();
    for (const value of ['one', 'two', 'three']) {
      type(value);
      key({ key: 's', metaKey: true });
      await flush();
      expect(document.querySelector('[data-testid="conflict-dialog"]')).toBeNull();
    }
    expect(uploads()).toHaveLength(3);
    expect(text()).toContain('v6 saved just now');
  });

  it('a file that changed since opening asks first; Overwrite saves anyway', async () => {
    await render();
    latest = { ...file, current_version: 4, updated_at: NOW_SEC - 60 };
    type('mine');
    key({ key: 's', metaKey: true });
    await flush();
    expect(uploads()).toHaveLength(0);
    const dialog = document.querySelector('[data-testid="conflict-dialog"]')!;
    expect(dialog.textContent).toContain('Are you sure?');
    expect(dialog.textContent).toContain('This file changed since you opened it.');
    expect(dialog.textContent).toContain('Ada saved version 4');
    await click(button('Overwrite'));
    await flush();
    expect(uploads()).toHaveLength(1);
    expect(uploads()[0].query.file_id).toBe('f1');
    expect(document.querySelector('[data-testid="conflict-dialog"]')).toBeNull();
  });

  it('Save as copy makes a new file beside it under a free name and opens that', async () => {
    savedId = 'f2';
    taken = ['plan (copy).md'];
    await render();
    latest = { ...file, current_version: 4 };
    type('mine');
    key({ key: 's', metaKey: true });
    await flush();
    await click(button('Save as copy'));
    await flush();
    // Version 0: only as a new file, so nothing of that name can be replaced.
    expect(uploads()[0].query).toEqual({ workspace_id: 'ws1', folder_id: 'd1', file_name: 'plan (copy 2).md', expected_version: '0' });
    expect(await readBlob(uploads()[0].init.body as Blob)).toBe('mine');
    // No leave question for text that was just saved into the copy.
    expect(document.querySelector('[data-testid="leave-dialog"]')).toBeNull();
    expect(where()).toBe('/text-editor/f2');
  });

  it('Save as copy: what is typed while it runs is offered in the copy', async () => {
    savedId = 'f2';
    await render();
    latest = { ...file, current_version: 4 };
    type('mine');
    key({ key: 's', metaKey: true });
    await flush();
    let open!: () => void;
    saveGate = new Promise((r) => { open = r; });
    await click(button('Save as copy'));
    await flush();
    type('mine and more');
    open();
    await flush();
    expect(where()).toBe('/text-editor/f2');
    const kept = Object.keys(localStorage).filter((k) => k.includes(':f2:'));
    expect(kept.map((k) => [k, JSON.parse(localStorage.getItem(k)!).text])).toEqual([['dosya_text_draft:ws1:f2:v1', 'mine and more']]);
  });

  it('Save as copy never replaces a file the listing missed: the name counts up', async () => {
    savedId = 'f2';
    unlisted = ['plan (copy).md', 'plan (copy 2).md'];
    await render();
    latest = { ...file, current_version: 4 };
    type('mine');
    key({ key: 's', metaKey: true });
    await flush();
    await click(button('Save as copy'));
    await flush();
    expect(replaced).toEqual([]);
    expect(uploads().map((u) => u.query.file_name)).toEqual(['plan (copy).md', 'plan (copy 2).md', 'plan (copy 3).md']);
    expect(await readBlob(uploads().at(-1)!.init.body as Blob)).toBe('mine');
    expect(toast.success).toHaveBeenCalledWith('Created plan (copy 3).md');
    expect(toast.error).not.toHaveBeenCalled();
    expect(where()).toBe('/text-editor/f2');
  });

  it('Save as copy says so when the copy cannot be stored, and keeps the changes', async () => {
    await render();
    latest = { ...file, current_version: 4 };
    refused = new ApiError(507, JSON.stringify({ ok: false, error: 'Storage full' }));
    type('mine');
    key({ key: 's', metaKey: true });
    await flush();
    await click(button('Save as copy'));
    await flush();
    expect(uploads()).toHaveLength(1);
    expect(toast.error).toHaveBeenCalledWith('Could not save this file', 'Storage full');
    expect(dot()).not.toBeNull();
  });

  it('Cancel in the conflict dialog saves nothing', async () => {
    await render();
    latest = { ...file, current_version: 4 };
    type('mine');
    key({ key: 's', metaKey: true });
    await flush();
    await click(button('Cancel'));
    await flush();
    expect(uploads()).toHaveLength(0);
    expect(dot()).not.toBeNull();
  });

  it('a failed save says so and keeps the changes', async () => {
    await render();
    refused = new ApiError(507, JSON.stringify({ ok: false, error: 'Storage full' }));
    type('mine');
    key({ key: 's', metaKey: true });
    await flush();
    expect(toast.error).toHaveBeenCalledWith('Could not save this file', 'Storage full');
    expect(dot()).not.toBeNull();
  });

  it('closing with unsaved changes asks; Keep editing stays, Discard changes leaves', async () => {
    await render();
    type('changed');
    await click(button('Close'));
    await flush();
    const dialog = () => document.querySelector('[data-testid="leave-dialog"]');
    expect(dialog()?.textContent).toContain('Are you sure?');
    expect(dialog()?.textContent).toContain('You have unsaved changes. They will be lost if you leave.');
    await click(button('Keep editing'));
    await flush();
    expect(dialog()).toBeNull();
    expect(where()).toBe('/text-editor/f1');
    key({ key: 'Escape' });
    await flush();
    expect(dialog()).not.toBeNull();
    await click(button('Discard changes'));
    await flush();
    expect(where()).toBe('/files?folder=d1');
  });

  it('closing with nothing changed just leaves; with history it goes back', async () => {
    await render();
    await click(button('Close'));
    await flush();
    expect(where()).toBe('/files?folder=d1');
    act(() => root!.unmount());
    root = null;
    await render('f1', { back: true });
    await click(button('Close'));
    await flush();
    expect(where()).toBe('/start');
  });

  it('the breadcrumb is guarded too', async () => {
    await render();
    type('changed');
    await click(button('Notes'));
    await flush();
    expect(document.querySelector('[data-testid="leave-dialog"]')).not.toBeNull();
  });

  it('closing or reloading the tab asks only while there are changes', async () => {
    await render();
    const unload = () => {
      const ev = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    expect(unload()).toBe(false);
    type('changed');
    expect(unload()).toBe(true);
    type(body);
    expect(unload()).toBe(false);
  });

  it('Version history opens the files page on the versions of this file', async () => {
    await render();
    await click(button('Version history'));
    await flush();
    expect(where()).toBe('/files?folder=d1&view=f1&tab=versions');
  });

  it('keystrokes in the editor do not reach app-level shortcut handlers (Cmd+K search included)', async () => {
    await render();
    const onDoc = vi.fn();
    document.addEventListener('keydown', onDoc);
    key({ key: 'k', metaKey: true });
    key({ key: 'a', metaKey: true });
    key({ key: 'Delete' });
    document.removeEventListener('keydown', onDoc);
    expect(onDoc).not.toHaveBeenCalled();
  });

  it('the toolbar formats the selection', async () => {
    body = 'hello';
    await render();
    act(() => { editor()!.setSelectionRange(0, 5); });
    await click(button('Bold (⌘B)') ?? button('Bold (Ctrl+B)'));
    expect(editor()!.value).toBe('**hello**');
    expect(dot()).not.toBeNull();
  });

  it('switches between split, edit and preview', async () => {
    await render();
    const pane = () => editor()!.closest('[data-testid="source-pane"]')!;
    const preview = () => document.querySelector('[data-testid="md-preview"]');
    await click(button('Preview'));
    expect(pane().className).toContain('hidden');
    expect(preview()).not.toBeNull();
    await click(button('Edit'));
    expect(pane().className).not.toContain('hidden');
    expect(preview()).toBeNull();
    await click(button('Split'));
    expect(preview()).not.toBeNull();
    expect(editor()?.value).toBe(body); // the editor was never remounted
  });

  it('a plain text file gets one pane: no toolbar, preview or view switch', async () => {
    file = { ...file, name: 'todo.txt', mime_type: 'text/plain' };
    body = 'buy milk';
    await render();
    expect(editor()?.value).toBe('buy milk');
    expect(document.querySelector('[role="toolbar"]')).toBeNull();
    expect(document.querySelector('[data-testid="md-preview"]')).toBeNull();
    expect(button('Split')).toBeUndefined();
    expect(text()).toContain('Plain text');
    expect(text()).toContain('2 words');
  });

  it('offers an unsaved draft from earlier; Restore puts it back', async () => {
    saveDraft(localStorage, { workspaceId: 'ws1', fileId: 'f1', version: 3 }, 'draft text', Date.now());
    await render();
    expect(text()).toContain('You have unsaved changes from earlier.');
    await click(button('Restore'));
    expect(editor()!.value).toBe('draft text');
    expect(dot()).not.toBeNull();
    expect(text()).not.toContain('You have unsaved changes from earlier.');
  });

  it('Discard drops the draft for good', async () => {
    saveDraft(localStorage, { workspaceId: 'ws1', fileId: 'f1', version: 3 }, 'draft text', Date.now());
    await render();
    await click(button('Discard'));
    expect(text()).not.toContain('You have unsaved changes from earlier.');
    expect(localStorage.length).toBe(0);
    expect(editor()!.value).toBe(body);
  });

  it('keeps a draft while editing and clears it on save', async () => {
    await render();
    type('work in progress');
    await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
    expect(localStorage.getItem('dosya_text_draft:ws1:f1:v3')).toContain('work in progress');
    key({ key: 's', metaKey: true });
    await flush();
    expect(localStorage.length).toBe(0);
    // What is typed next belongs to the version just saved: that is the draft
    // the editor looks for when this file is opened again.
    type('more work');
    await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
    expect(localStorage.getItem('dosya_text_draft:ws1:f1:v4')).toContain('more work');
  });

  // ── Unsaved text ─────────────────────────────────────────────

  describe('unsaved text', () => {
    const BANNER = 'You have unsaved changes from earlier.';
    const WORK = 'Two hours of work.';
    const banner = () => document.querySelector('[role="status"]')?.textContent ?? '';
    const conflict = () => document.querySelector('[data-testid="conflict-dialog"]');
    /** Longer than the page waits before it writes a draft. */
    const pause = () => act(async () => { await new Promise((r) => setTimeout(r, 450)); });
    const drafts = () => Object.values({ ...localStorage }).map((v) => JSON.parse(v as string).text as string).sort();
    const keepDraft = (version: number, content: string, by?: string, savedAt = Date.now()) =>
      saveDraft(localStorage, { workspaceId: 'ws1', fileId: 'f1', version }, content, savedAt, by);
    const close = () => { act(() => root!.unmount()); root = null; };
    async function save() {
      key({ key: 's', metaKey: true });
      await flush();
    }

    it('names the person who typed it, and is offered to nobody else', async () => {
      await render();
      type(WORK);
      await pause();
      close();
      useSession.setState({ user: { id: 'u2' } as never });
      await render();
      expect(banner()).toBe('');
      close();
      useSession.setState({ user: { id: 'u1' } as never });
      await render();
      expect(banner()).toContain(BANNER);
    });

    it('opened straight on the file, the page asks who is signed in before it offers any', async () => {
      // The answer comes after the file itself.
      me = async () => { await new Promise((r) => setTimeout(r, 20)); return signedInAs('u1')(); };
      keepDraft(3, "Somebody else's.", 'u2');
      await render();
      await pause();
      expect(editor()?.value).toBe(body);
      expect(banner()).toBe('');
      // Nor is it left in the storage for them to find.
      expect(drafts()).toEqual([]);
      close();
      useSession.setState({ user: null });
      keepDraft(3, WORK, 'u1');
      await render();
      await pause();
      expect(banner()).toContain(BANNER);
    });

    it('gets its name later when it was not known at first who is signed in', async () => {
      let answers = false;
      me = async () => { if (!answers) throw new TypeError('network'); return signedInAs('u1')(); };
      await render();
      type(WORK);
      await pause();
      const by = () => Object.values({ ...localStorage }).map((v) => JSON.parse(v as string).by);
      expect(by()).toEqual([undefined]);
      answers = true;
      act(() => { window.dispatchEvent(new Event('focus')); });
      await pause();
      await pause();
      expect(by()).toEqual(['u1']);
      expect(drafts()).toEqual([WORK]);
    });

    it('typed before a Restore and the restored text both survive an undo', async () => {
      keepDraft(3, WORK, 'u1');
      await render();
      type('Typed first.');
      await pause();
      await click(button('Restore'));
      type('Typed first.');
      await pause();
      expect(drafts()).toEqual(['Two hours of work.', 'Typed first.'].sort());
    });

    it('that names nobody is still offered when it is not known who is signed in', async () => {
      me = async () => { throw new TypeError('network'); };
      keepDraft(3, WORK);
      await render();
      expect(editor()?.value).toBe(body);
      expect(banner()).toContain(BANNER);
    });

    it('does not keep the file closed when nobody answers who is signed in', async () => {
      me = () => new Promise(() => {});
      keepDraft(3, WORK, 'u2');
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
      try {
        await render();
        expect(editor()).toBeNull();
        await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
        expect(editor()?.value).toBe(body);
        expect(banner()).toBe('');
      } finally {
        vi.useRealTimers();
      }
    });

    it('typed against an older version is offered, and the page says that the file has moved on', async () => {
      file = { ...file, current_version: 4 };
      keepDraft(3, WORK, 'u1', Date.now() - 3_600_000);
      await render();
      expect(banner()).toContain(BANNER);
      expect(banner()).toContain('Version 4 was saved 2m ago.');
      // The minutes count up: a screen reader must not read the banner out again each time.
      expect(document.querySelector('[role="status"] [aria-live="off"]')?.textContent).toContain('2m ago');
      expect(editor()!.value).toBe(body);
    });

    it('restored over a newer version, is saved over it only after asking', async () => {
      file = { ...file, current_version: 4 };
      keepDraft(3, WORK, 'u1');
      await render();
      await click(button('Restore'));
      expect(editor()!.value).toBe(WORK);
      await save();
      expect(uploads()).toHaveLength(0);
      expect(conflict()!.textContent).toContain('This file changed since you opened it.');
      await click(button('Cancel'));
      await flush();
      expect(drafts()).toEqual([WORK]);
      await save();
      expect(uploads()).toHaveLength(0);
      await click(button('Overwrite'));
      await flush();
      expect(uploads()).toHaveLength(1);
      expect(await readBlob(uploads()[0].init.body as Blob)).toBe(WORK);
      expect(drafts()).toEqual([]);
      // From here on it is an ordinary edit of the version just saved.
      type(WORK + ' And more.');
      await save();
      expect(conflict()).toBeNull();
      expect(uploads()).toHaveLength(2);
    });

    it('restored over a newer version, can become a copy beside it', async () => {
      savedId = 'f2';
      file = { ...file, current_version: 4 };
      keepDraft(3, WORK, 'u1');
      await render();
      await click(button('Restore'));
      await save();
      await click(button('Save as copy'));
      await flush();
      expect(uploads().map((u) => u.query.file_id)).toEqual([undefined]);
      expect(where()).toBe('/text-editor/f2');
      expect(drafts()).toEqual([]);
    });

    it('still on offer is not lost by saving something else', async () => {
      keepDraft(3, WORK, 'u1');
      await render();
      type('A quick fix.');
      await save();
      expect(uploads()).toHaveLength(1);
      expect(drafts()).toEqual([WORK]);
      expect(banner()).toContain(BANNER);
      expect(banner()).toContain('Version 4 was saved just now.');
      await click(button('Restore'));
      await save();
      expect(conflict()).not.toBeNull();
      expect(uploads()).toHaveLength(1);
    });

    it('still on offer is not written over by typing, nor given up with it', async () => {
      keepDraft(3, WORK, 'u1');
      await render();
      type('Something else.');
      await pause();
      expect(drafts()).toEqual(['Something else.', WORK]);
      await click(button('Close'));
      await flush();
      await click(button('Discard changes'));
      await flush();
      expect(where()).toBe('/files?folder=d1');
      expect(drafts()).toEqual([WORK]);
    });

    it('taken back leaves nothing to offer', async () => {
      await render();
      type('x');
      await pause();
      expect(drafts()).toEqual(['x']);
      type(body);
      expect(drafts()).toEqual([]);
    });

    it('is offered whatever the clock said when it was typed', async () => {
      keepDraft(3, WORK, 'u1', 1_000);
      await render();
      expect(banner()).toContain(BANNER);
    });

    it('typed while a save runs is a draft of the new version', async () => {
      await render();
      type('Saved.');
      let finish!: () => void;
      saveGate = new Promise((r) => { finish = r; });
      await save();
      type('Saved. And typed meanwhile.');
      await pause();
      finish();
      await flush();
      await pause();
      expect(Object.keys(localStorage)).toEqual(['dosya_text_draft:ws1:f1:v4']);
      expect(drafts()).toEqual(['Saved. And typed meanwhile.']);
    });

    it('cannot be restored in the middle of a save', async () => {
      keepDraft(3, WORK, 'u1');
      await render();
      type('A quick fix.');
      let finish!: () => void;
      saveGate = new Promise((r) => { finish = r; });
      await save();
      expect((button('Restore') as HTMLButtonElement).disabled).toBe(true);
      finish();
      await flush();
      expect((button('Restore') as HTMLButtonElement).disabled).toBe(false);
    });
  });

  it('refuses a password-locked file without fetching it', async () => {
    file = { ...file, lock_mode: 'full_lock' };
    await render();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(editor()).toBeNull();
    expect(text()).toContain('Locked with a password');
  });

  it('refuses a file over 2 MB, and a file that is not Markdown or text', async () => {
    file = { ...file, size_bytes: 3 * 1024 * 1024 };
    await render();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(text()).toContain('Files over 2 MB can be viewed but not edited.');
    act(() => root!.unmount());
    root = null;
    file = { ...file, size_bytes: 40, name: 'data.json' };
    await render();
    expect(editor()).toBeNull();
    expect(text()).toContain('This file cannot be edited here.');
  });

  // ── Find / replace ───────────────────────────────────────────

  it("Cmd+F opens the editor's find bar from anywhere on the page, labelled in the app's language", async () => {
    await render();
    const findPanel = () => document.querySelector('[data-testid="find-panel"]');
    expect(findPanel()).toBeNull();
    // Focus on the toolbar, not the text.
    const ev = key({ key: 'f', metaKey: true }, button('Bold (⌘B)') ?? button('Bold (Ctrl+B)')!);
    await flush();
    expect(ev.defaultPrevented).toBe(true); // not the browser's find
    expect(findPanel()?.getAttribute('data-field')).toBe('search');
    expect(findPanel()?.textContent).toBe('Find|Replace all|Close find');
  });

  it('Ctrl+F works too, and Cmd+Alt+F opens straight on Replace', async () => {
    await render();
    key({ key: 'f', ctrlKey: true });
    await flush();
    expect(document.querySelector('[data-testid="find-panel"]')?.getAttribute('data-field')).toBe('search');
    key({ key: 'ƒ', code: 'KeyF', metaKey: true, altKey: true });
    await flush();
    expect(document.querySelector('[data-testid="find-panel"]')?.getAttribute('data-field')).toBe('replace');
  });

  it('Cmd+F in Preview brings the source back with the bar open', async () => {
    await render();
    await click(button('Preview'));
    key({ key: 'f', metaKey: true }, window);
    await flush();
    expect(editor()!.closest('[data-testid="source-pane"]')!.className).not.toContain('hidden');
    expect(document.querySelector('[data-testid="find-panel"]')).not.toBeNull();
  });

  it('Escape closes the find bar first, even with unsaved changes; the next Escape asks to leave', async () => {
    await render();
    type('changed');
    key({ key: 'f', metaKey: true });
    await flush();
    key({ key: 'Escape' });
    await flush();
    expect(document.querySelector('[data-testid="find-panel"]')).toBeNull();
    expect(document.querySelector('[data-testid="leave-dialog"]')).toBeNull();
    expect(where()).toBe('/text-editor/f1');
    key({ key: 'Escape' });
    await flush();
    expect(document.querySelector('[data-testid="leave-dialog"]')).not.toBeNull();
  });

  it('a plain text file gets find too', async () => {
    file = { ...file, name: 'todo.txt', mime_type: 'text/plain' };
    body = 'buy milk';
    await render();
    key({ key: 'f', metaKey: true });
    await flush();
    expect(document.querySelector('[data-testid="find-panel"]')).not.toBeNull();
  });
});
