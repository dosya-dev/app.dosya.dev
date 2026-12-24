import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// Saving an edited picture must not go over a version somebody else saved
// while the editor was open.

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
vi.mock('@/components/comments/api', () => ({
  listComments: vi.fn().mockResolvedValue([]), postComment: vi.fn(), deleteComment: vi.fn(),
  editComment: vi.fn(), searchMentionable: vi.fn().mockResolvedValue([]),
}));
const toasts: string[] = [];
vi.mock('@/lib/toast', () => ({
  toast: {
    info: vi.fn(), success: (_t: string, body?: string) => { toasts.push(`ok: ${body}`); },
    error: (_t: string, body?: string) => { toasts.push(`error: ${body}`); },
  },
}));
let process: (r: { dest: Blob }) => Promise<void>;
const destroyed = vi.fn();
vi.mock('@pqina/pintura', () => ({
  getEditorDefaults: () => ({}),
  appendEditor: vi.fn(() => ({ on: (_e: string, fn: typeof process) => { process = fn; }, destroy: destroyed })),
}));
vi.mock('@pqina/pintura/pintura.css', () => ({}));

const { ApiError } = await import('@/api/client');
const { FileViewer } = await import('./file-viewer');

let current = 3;
let inits: Record<string, unknown>[] = [];
let putConflict = false;
const onRefresh = vi.fn();
const conflict = () => JSON.stringify({ ok: false, error: 'version_conflict', current_version: current });

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  current = 3; inits = []; putConflict = false; toasts.length = 0; onRefresh.mockClear(); destroyed.mockClear();
  apiMock.mockImplementation(async (path: string, options?: RequestInit) => {
    if (path === '/api/upload/init') {
      const body = JSON.parse(String(options?.body)) as Record<string, unknown>;
      inits.push(body);
      if (typeof body.expected_version === 'number' && body.expected_version !== current) throw new ApiError(409, conflict());
      return { ok: true, session_id: 's1' };
    }
    if (path.endsWith('/versions')) {
      return { ok: true, current_version: current, versions: [{ version_number: current, size_bytes: 1, uploader_name: null, created_at: 1 }] };
    }
    throw new Error('network disabled in test');
  });
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method !== 'PUT') return new Response('x');
    return putConflict ? new Response(conflict(), { status: 409 }) : new Response(JSON.stringify({ ok: true }), { status: 201 });
  }));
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
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 5)); });

async function openEditor() {
  const file = {
    id: 'f1', name: 'cat.png', size_bytes: 1, mime_type: 'image/png', extension: 'png', region: 'weur',
    created_at: 1, updated_at: 1, current_version: 1, lock_mode: 'none', is_hidden: 0, uploaded_by: 'u1',
    uploader_name: 'User', share_count: 0, comment_count: 0, is_synced: 0,
  };
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(FileViewer, {
      file: file as never, files: [file] as never, workspaceId: 'w1',
      onClose: () => {}, onNavigate: () => {}, onRefresh,
    }));
  });
  await settle();
  const edit = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Edit' || b.getAttribute('aria-label') === 'Edit' || b.title === 'Edit');
  expect(edit).toBeTruthy();
  await act(async () => { edit!.click(); });
  await settle();
  expect(process).toBeTruthy();
}
const save = async () => { await act(async () => { await process({ dest: new Blob(['y'], { type: 'image/png' }) }); }); await settle(); };
const dialogs = () => [...document.querySelectorAll('[role="dialog"][aria-label="cat.png"]')];
/** The viewer is one dialog, the editor over it the second. */
const editorIsOpen = () => dialogs().length === 2;

describe('saving an edited picture', () => {
  it('starts from the bytes the server has now and names their version', async () => {
    await openEditor();
    const read = vi.mocked(fetch).mock.calls.find(([u]) => String(u).endsWith('/api/files/f1/raw'))!;
    expect(read[1]).toMatchObject({ cache: 'no-cache' });
    await save();
    expect(inits[0]).toMatchObject({ file_id: 'f1', expected_version: 3 });
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatch(/^ok:/);
    expect(editorIsOpen()).toBe(false);
  });

  it.each([['before the save', false], ['while the save is on its way', true]])('leaves a version saved %s alone and keeps the drawing', async (_when, late) => {
    await openEditor();
    if (late) putConflict = true; else current = 4;
    await save();
    expect(toasts).toEqual(['error: This file changed since you opened it.']);
    expect(editorIsOpen()).toBe(true);
    expect(destroyed).not.toHaveBeenCalled();
    expect(onRefresh).not.toHaveBeenCalled();
    // Closing the editor brings in the newer version.
    const close = dialogs().pop()!.querySelector('button')!;
    await act(async () => { close.click(); });
    await settle();
    expect(onRefresh).toHaveBeenCalled();
  });
});
