import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// Keep the editor's failure path quiet: toast renders into the real DOM and
// api() would hit the network. Neither belongs in this unit test.
vi.mock('@/lib/toast', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
const apiMock = vi.fn().mockRejectedValue(new Error('network disabled in test'));
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { TextEditorOverlay } = await import('./text-editor');
const { ApiError } = await import('@/api/client');
const { toast } = await import('@/lib/toast');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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

async function flush(ticks = 20) {
  for (let i = 0; i < ticks; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
}

describe('TextEditorOverlay initial content fetch', () => {
  it('sends the session cookie (credentials: include) so cross-origin editing works', async () => {
    // ok:false makes the load reject before the CodeMirror dynamic imports run;
    // the request options are all this test is about.
    const fetchMock = vi.fn().mockResolvedValue({ ok: false });
    vi.stubGlobal('fetch', fetchMock);

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(createElement(TextEditorOverlay, {
        file: { id: 'f1', name: 'page.html', mime_type: 'text/plain' },
        rawUrl: 'https://api.example.test/api/files/f1/raw?_t=1',
        workspaceId: 'w1',
        onClose: () => {},
        onSaved: () => {},
      }));
      await flush();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.example.test/api/files/f1/raw?_t=1',
      expect.objectContaining({ credentials: 'include' }),
    );
  });
});

describe('TextEditorOverlay unsaved changes', () => {
  async function openWith(text: string, onClose: () => void, onSaved: () => void = () => {}, currentVersion?: number) {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, text: async () => text }));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(createElement(TextEditorOverlay, {
        file: { id: 'f1', name: 'data.json', mime_type: 'application/json' },
        rawUrl: 'https://api.example.test/api/files/f1/raw',
        workspaceId: 'w1',
        currentVersion,
        onClose,
        onSaved,
      }));
      await flush();
    });
    // The editor mounts after the async load; let each step settle outside one long act().
    for (let i = 0; i < 300 && !container!.querySelector('.cm-content'); i++) {
      await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    }
    const { EditorView } = await import('@codemirror/view');
    return EditorView.findFromDOM(container!.querySelector('.cm-editor') as HTMLElement)!;
  }
  const closeButton = () => container!.querySelector('button[title]') as HTMLButtonElement;
  const leaveDialog = () => document.body.querySelector('[data-testid="overlay-leave-dialog"]');

  it('closes straight away when nothing changed', async () => {
    const onClose = vi.fn();
    await openWith('{}', onClose);
    await act(async () => { closeButton().click(); await flush(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(leaveDialog()).toBeNull();
  });

  it('asks before discarding an edit, and Keep editing keeps it', async () => {
    const onClose = vi.fn();
    const view = await openWith('{}', onClose);
    await act(async () => { view.dispatch({ changes: { from: 2, insert: '\n// note' } }); await flush(); });
    await act(async () => { closeButton().click(); await flush(); });
    expect(onClose).not.toHaveBeenCalled();
    expect(leaveDialog()).not.toBeNull();
    expect(leaveDialog()!.textContent).toContain('Are you sure?');

    const keep = [...leaveDialog()!.querySelectorAll('button')].find((b) => b.textContent === 'Keep editing')!;
    await act(async () => { keep.click(); await flush(); });
    expect(onClose).not.toHaveBeenCalled();
    expect(view.state.doc.toString()).toBe('{}\n// note');
  });

  it('Discard changes closes', async () => {
    const onClose = vi.fn();
    const view = await openWith('{}', onClose);
    await act(async () => { view.dispatch({ changes: { from: 2, insert: 'x' } }); await flush(); });
    await act(async () => { closeButton().click(); await flush(); });
    const discard = [...leaveDialog()!.querySelectorAll('button')].find((b) => b.textContent === 'Discard changes')!;
    await act(async () => { discard.click(); await flush(); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('typing back to the original text is not a change', async () => {
    const onClose = vi.fn();
    const view = await openWith('{}', onClose);
    await act(async () => { view.dispatch({ changes: { from: 2, insert: 'x' } }); await flush(); });
    await act(async () => { view.dispatch({ changes: { from: 2, to: 3 } }); await flush(); });
    await act(async () => { closeButton().click(); await flush(); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Cmd/Ctrl+S saves instead of opening the browser save dialog', async () => {
    const view = await openWith('{}', () => {});
    apiMock.mockClear();
    const ev = new KeyboardEvent('keydown', { key: 's', metaKey: true, bubbles: true, cancelable: true });
    await act(async () => { view.contentDOM.dispatchEvent(ev); await flush(); });
    expect(ev.defaultPrevented).toBe(true);
    expect(apiMock).toHaveBeenCalledTimes(1);
  });

  const saveButton = () => [...container!.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Save version')!;

  it('saves in one request, as a new version of the file, and closes', async () => {
    const onClose = vi.fn();
    const onSaved = vi.fn();
    await openWith('{}', onClose, onSaved);
    apiMock.mockClear();
    apiMock.mockResolvedValueOnce({ ok: true, file: { id: 'f1', version: 2 } });
    await act(async () => { saveButton().click(); await flush(); });
    expect(apiMock).toHaveBeenCalledTimes(1);
    const [path, init] = apiMock.mock.calls[0] as [string, RequestInit];
    const { pathname, searchParams } = new URL(path, 'https://x');
    expect(pathname).toBe('/api/upload/file');
    expect(Object.fromEntries(searchParams)).toEqual({ workspace_id: 'w1', file_id: 'f1', file_name: 'data.json' });
    expect(init).toMatchObject({ method: 'PUT', headers: { 'Content-Type': 'application/json' } });
    expect((init.body as Blob).size).toBe(2);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('names the version it was opened on, and keeps the text when somebody saved a newer one', async () => {
    const onClose = vi.fn();
    const onSaved = vi.fn();
    const view = await openWith('{}', onClose, onSaved, 4);
    expect(vi.mocked(fetch).mock.calls[0][1]).toMatchObject({ cache: 'no-cache' });
    await act(async () => { view.dispatch({ changes: { from: 2, insert: 'x' } }); await flush(); });
    apiMock.mockClear();
    apiMock.mockRejectedValueOnce(new ApiError(409, JSON.stringify({ ok: false, error: 'version_conflict', current_version: 5 })));
    await act(async () => { saveButton().click(); await flush(); });
    expect(new URL(apiMock.mock.calls[0][0] as string, 'https://x').searchParams.get('expected_version')).toBe('4');
    expect(toast.error).toHaveBeenLastCalledWith('Save failed', 'This file changed since you opened it.');
    expect(onClose).not.toHaveBeenCalled();
    expect(view.state.doc.toString()).toBe('{}x');
    // Closing brings in the newer version.
    expect(onSaved).not.toHaveBeenCalled();
    await act(async () => { closeButton().click(); await flush(); });
    const discard = [...leaveDialog()!.querySelectorAll('button')].find((b) => b.textContent === 'Discard changes')!;
    await act(async () => { discard.click(); await flush(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("a refused save keeps the editor open and shows the server's reason", async () => {
    const onClose = vi.fn();
    await openWith('{}', onClose);
    apiMock.mockRejectedValueOnce(new ApiError(413, JSON.stringify({ ok: false, error: 'Storage full' })));
    await act(async () => { saveButton().click(); await flush(); });
    expect(toast.error).toHaveBeenLastCalledWith('Save failed', 'Storage full');
    expect(onClose).not.toHaveBeenCalled();
    expect(saveButton().disabled).toBe(false);
  });
});
