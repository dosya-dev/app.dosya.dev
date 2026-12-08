import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
const toastError = vi.fn();
vi.mock('@/lib/toast', () => ({ toast: { error: (...a: unknown[]) => toastError(...a), success: vi.fn(), info: vi.fn() } }));
// The upload queue is the real store; the picker only fills it.
const uploadFromPicker = vi.fn();
vi.mock('@/lib/upload-drop', () => ({ uploadFromPicker: (...a: unknown[]) => uploadFromPicker(...a) }));

const { AlbumDialog } = await import('./album-dialog');
const { useWorkspace } = await import('@/stores/workspace');
const { useUploads } = await import('@/stores/uploads');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

const made = { id: 'ml_new', title: 'Night Drive', kind: 'album', home_folder_id: 'fo_home' };
let root: Root | null = null;
let el: HTMLDivElement | null = null;
let onSaved: ReturnType<typeof vi.fn>;

beforeEach(() => {
  useWorkspace.setState({ activeId: 'ws_1' });
  useUploads.setState({ items: [] });
  apiMock.mockReset();
  toastError.mockReset();
  uploadFromPicker.mockReset();
  onSaved = vi.fn();
  apiMock.mockImplementation((p: unknown, init?: { method?: string }) => {
    const path = String(p);
    if (path === '/api/music/lists' && init?.method === 'POST') return Promise.resolve({ ok: true, list: made });
    if (path.endsWith('/home-folder')) return Promise.resolve({ ok: true, folder_id: 'fo_home' });
    return Promise.resolve({ ok: true, added: 1 });
  });
});
afterEach(() => { if (root) act(() => root!.unmount()); el?.remove(); root = null; el = null; });

const flush = async () => { await act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); }); };

async function mount(props: Partial<React.ComponentProps<typeof AlbumDialog>> = {}) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
        <AlbumDialog mode="create" open onOpenChange={() => {}} onSaved={onSaved as never} {...props} />
      </QueryClientProvider>,
    );
  });
}
const $ = <T extends Element>(sel: string) => document.body.querySelector<T>(sel)!;
async function type(sel: string, value: string, proto: 'input' | 'textarea' | 'select' = 'input') {
  const node = $<HTMLInputElement>(sel);
  const ctor = proto === 'select' ? HTMLSelectElement : proto === 'textarea' ? HTMLTextAreaElement : HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(ctor.prototype, 'value')!.set!.call(node, value);
    node.dispatchEvent(new Event(proto === 'select' ? 'change' : 'input', { bubbles: true }));
  });
}
const submit = async () => { await act(async () => { $('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); await flush(); };
const calls = (match: (p: string, init?: { method?: string; body?: string }) => boolean) =>
  apiMock.mock.calls.filter(([p, init]) => match(String(p), init as never)).map(([p, init]) => ({ path: String(p), body: init?.body ? JSON.parse(init.body) : null }));

describe('AlbumDialog', () => {
  it('create album sends kind album with album_type and release_date', async () => {
    await mount();
    await type('#album-title', 'Night Drive');
    await type('#album-artist', 'The Lamps');
    await type('#album-type', 'ep', 'select');
    await type('#album-release', '2026-03-14');
    await type('#album-genre', 'Synthwave');
    await submit();
    const [post] = calls((p, i) => p === '/api/music/lists' && i?.method === 'POST');
    expect(post.body).toMatchObject({
      workspace_id: 'ws_1', kind: 'album', title: 'Night Drive', artist: 'The Lamps', album_type: 'ep', release_date: '2026-03-14', genre: 'Synthwave',
    });
    expect(onSaved).toHaveBeenCalledWith(made, { share: false });
    // Only me: nobody is added.
    expect(calls((p) => p.endsWith('/members'))).toHaveLength(0);
  });

  it('invalid date blocks submit', async () => {
    await mount();
    await type('#album-title', 'Night Drive');
    await type('#album-release', '2026-02-30');
    expect($('[data-testid="album-date-error"]')).not.toBeNull();
    expect($<HTMLButtonElement>('[data-action="submit-album"]').disabled).toBe(true);
    await submit();
    expect(calls((p) => p === '/api/music/lists')).toHaveLength(0);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('Everyone in workspace sets workspace member', async () => {
    await mount();
    await type('#album-title', 'Night Drive');
    await type('#album-visibility', 'everyone', 'select');
    await submit();
    const [put] = calls((p, i) => p === '/api/music/lists/ml_new/members' && i?.method === 'PUT');
    expect(put.body).toEqual({ workspace_id: 'ws_1', members: [{ principal_type: 'workspace', principal_id: 'ws_1', role: 'viewer' }] });
    expect(onSaved).toHaveBeenCalledWith(made, { share: false });
  });

  it('Chosen people asks the page to open Share', async () => {
    await mount();
    await type('#album-title', 'Night Drive');
    await type('#album-visibility', 'chosen', 'select');
    await submit();
    expect(onSaved).toHaveBeenCalledWith(made, { share: true });
    expect(calls((p) => p.endsWith('/members'))).toHaveLength(0);
  });

  it('upload appends new files in pick order', async () => {
    const mk = (n: string) => new File(['x'], n, { type: 'audio/mpeg' });
    const files = [mk('a.mp3'), mk('b.mp3'), mk('c.mp3')];
    uploadFromPicker.mockImplementation(async (picked: File[]) => {
      useUploads.getState().addItems(picked.map((f, i) => ({
        id: `u${i}`, session_id: null, fileName: f.name, fileSize: f.size, mimeType: f.type, workspace_id: 'ws_1', folder_id: 'fo_home',
        status: 'uploading' as const, progress: 0, bytesUploaded: 0, part_size: null, total_parts: null, uploaded_parts: [],
      })));
    });
    await mount();
    await type('#album-title', 'Night Drive');
    const input = $<HTMLInputElement>('[data-testid="album-songs-input"]');
    await act(async () => {
      Object.defineProperty(input, 'files', { value: files, configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect([...document.body.querySelectorAll('[data-entry]')]).toHaveLength(3);
    await submit();

    expect(calls((p) => p.endsWith('/home-folder'))).toHaveLength(1);
    expect(uploadFromPicker).toHaveBeenCalledTimes(1);
    expect(uploadFromPicker.mock.calls[0][1]).toEqual({ workspace_id: 'ws_1', folder_id: 'fo_home' });
    const added = () => calls((p, i) => p === '/api/music/lists/ml_new/items' && i?.method === 'POST').flatMap((c) => c.body.file_ids as string[]);
    expect(added()).toEqual([]);

    // The second and third finish first: nothing is added until the first one lands.
    const done = (id: string, fileId: string) => act(async () => { useUploads.getState().patchItem(id, { status: 'complete', progress: 100, fileId }); });
    await done('u1', 'f_b'); await flush();
    await done('u2', 'f_c'); await flush();
    expect(added()).toEqual([]);
    await done('u0', 'f_a'); await flush();
    expect(added()).toEqual(['f_a', 'f_b', 'f_c']);
    // The order the member chose is the order they were added in: no reorder call.
    expect(calls((p, i) => i?.method === 'PUT' && p.endsWith('/items'))).toHaveLength(0);
  });

  it('edit sends only the fields that changed, and nothing when nothing changed', async () => {
    const list = { ...made, kind: 'album', album_type: 'single', artist: 'A', genre: null, release_date: null, description: null, cover_file_id: null, cover_file_ids: [] };
    apiMock.mockImplementation(() => Promise.resolve({ ok: true, list: { ...list, title: 'Renamed' } }));
    await mount({ mode: 'edit', list: list as never });
    expect(document.body.querySelector('[data-testid="album-entries"]')).toBeNull();
    await type('#album-title', 'Renamed');
    await submit();
    const [patch] = calls((p, i) => p === '/api/music/lists/ml_new' && i?.method === 'PATCH');
    expect(patch.body).toEqual({ workspace_id: 'ws_1', title: 'Renamed' });
    expect(onSaved).toHaveBeenCalled();

    apiMock.mockClear(); onSaved.mockClear();
    act(() => root!.unmount()); el!.remove();
    await mount({ mode: 'edit', list: list as never });
    await submit();
    expect(calls((p, i) => i?.method === 'PATCH')).toHaveLength(0);
    expect(onSaved).not.toHaveBeenCalled();
  });

  describe('background work after create', () => {
    const rows = (names: string[]) => useUploads.getState().addItems(names.map((n) => ({
      id: `r:${n}`, session_id: null, fileName: n, fileSize: 1, mimeType: '', workspace_id: 'ws_1', folder_id: 'fo_home',
      status: 'uploading' as const, progress: 0, bytesUploaded: 0, part_size: null, total_parts: null, uploaded_parts: [],
    })));
    const finish = (n: string, patch: Record<string, unknown>) => act(async () => { useUploads.getState().patchItem(`r:${n}`, patch as never); });
    const pickFiles = async (testid: string, files: File[]) => {
      const input = $<HTMLInputElement>(`[data-testid="${testid}"]`);
      await act(async () => {
        Object.defineProperty(input, 'files', { value: files, configurable: true });
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
    };
    const song = (n: string) => new File(['x'], n, { type: 'audio/mpeg' });
    const added = () => calls((p, i) => p === '/api/music/lists/ml_new/items' && i?.method === 'POST').flatMap((c) => c.body.file_ids as string[]);
    beforeEach(() => { uploadFromPicker.mockImplementation(async (picked: File[]) => { rows(picked.map((f) => f.name)); }); });

    it('a middle upload failing leaves a gap: the others are added in order and the member is told', async () => {
      await mount();
      await type('#album-title', 'Night Drive');
      await pickFiles('album-songs-input', [song('a.mp3'), song('b.mp3'), song('c.mp3')]);
      await submit();
      await finish('c.mp3', { status: 'complete', fileId: 'f_c' });
      await finish('b.mp3', { status: 'error', error: 'boom' });
      await finish('a.mp3', { status: 'complete', fileId: 'f_a' });
      await flush();
      expect(added()).toEqual(['f_a', 'f_c']);
      expect(toastError.mock.calls.map((c) => String(c[0])).join('|')).toContain('didn’t upload');
    });

    it('an interrupted upload that is retried and completes is still added', async () => {
      await mount();
      await type('#album-title', 'Night Drive');
      await pickFiles('album-songs-input', [song('a.mp3')]);
      await submit();
      await finish('a.mp3', { status: 'interrupted' });
      await flush();
      expect(added()).toEqual([]);
      await finish('a.mp3', { status: 'complete', fileId: 'f_a' });
      await flush();
      expect(added()).toEqual(['f_a']);
    });

    it('an upload cleared from the list without finishing stops waiting', async () => {
      await mount();
      await type('#album-title', 'Night Drive');
      await pickFiles('album-songs-input', [song('a.mp3'), song('b.mp3')]);
      await submit();
      await finish('b.mp3', { status: 'complete', fileId: 'f_b' });
      await act(async () => { useUploads.getState().removeItem('r:a.mp3'); });
      await flush();
      expect(added()).toEqual(['f_b']);
    });

    it('mixed Files songs and uploads are put in the order shown', async () => {
      let order = ['f_x'];
      apiMock.mockImplementation((p: unknown, init?: { method?: string; body?: string }) => {
        const path = String(p);
        if (path === '/api/music/lists' && init?.method === 'POST') return Promise.resolve({ ok: true, list: made });
        if (path.endsWith('/home-folder')) return Promise.resolve({ ok: true, folder_id: 'fo_home' });
        if (path.startsWith('/api/music/library?')) return Promise.resolve({ ok: true, view: 'songs', items: [{ file_id: 'f_x', name: 'x.mp3', title: 'X', size_bytes: 1, created_at: 1, folder_id: null, extension: 'mp3' }], total: 1, next_cursor: null });
        if (path.startsWith('/api/music/lists/ml_new/items') && init?.method === 'POST') { order = [...order, ...JSON.parse(init.body!).file_ids]; return Promise.resolve({ ok: true, added: 1 }); }
        if (path.startsWith('/api/music/lists/ml_new/items') && init?.method === 'PUT') return Promise.resolve({ ok: true });
        if (path.startsWith('/api/music/lists/ml_new/items')) return Promise.resolve({ ok: true, items: order.map((id, position) => ({ file_id: id, position })) });
        return Promise.resolve({ ok: true });
      });
      await mount();
      await type('#album-title', 'Night Drive');
      await act(async () => { $<HTMLElement>('[data-action="add-from-files"]').click(); });
      await flush();
      await act(async () => { $<HTMLElement>('[data-song="f_x"]').click(); });
      await act(async () => { $<HTMLElement>('[data-action="confirm-add-songs"]').click(); });
      await pickFiles('album-songs-input', [song('up.mp3')]);
      // Move the upload above the Files song.
      const handle = document.body.querySelectorAll<HTMLElement>('[data-entry] button')[2];
      await act(async () => { handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })); });
      await submit();
      await finish('up.mp3', { status: 'complete', fileId: 'f_up' });
      await flush();
      const [put] = calls((p, i) => i?.method === 'PUT' && p.endsWith('/items'));
      expect(put.body.file_ids).toEqual(['f_up', 'f_x']);
    });

    it('a cover is uploaded and saved as cover_file_id', async () => {
      await mount();
      await type('#album-title', 'Night Drive');
      await pickFiles('album-cover-input', [new File(['x'], 'cover.png', { type: 'image/png' })]);
      await submit();
      await finish('cover.png', { status: 'complete', fileId: 'img1' });
      await flush();
      const [patch] = calls((p, i) => p === '/api/music/lists/ml_new' && i?.method === 'PATCH');
      expect(patch.body).toEqual({ workspace_id: 'ws_1', cover_file_id: 'img1' });
    });

    it('a failed cover upload tells the member and saves nothing', async () => {
      await mount();
      await type('#album-title', 'Night Drive');
      await pickFiles('album-cover-input', [new File(['x'], 'cover.png', { type: 'image/png' })]);
      await submit();
      await finish('cover.png', { status: 'error', error: 'boom' });
      await flush();
      expect(calls((p, i) => i?.method === 'PATCH')).toHaveLength(0);
      expect(toastError.mock.calls.map((c) => String(c[0])).join('|')).toContain('cover image');
    });
  });
});
