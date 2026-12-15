import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Album's part of the Details tab: camera block, "In albums" chips, Add to
// album and Archive/Unarchive. Nothing of it exists with the switch off.
const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
vi.mock('@/components/comments/api', () => ({
  listComments: vi.fn().mockResolvedValue([]), postComment: vi.fn(), deleteComment: vi.fn(),
  editComment: vi.fn(), searchMentionable: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/lib/personas-device/engine-host', () => import('@/lib/personas-device/__fixtures__/fake-host'));

const { FileViewer } = await import('./file-viewer');
const { useSession } = await import('@/stores/session');
const { useWorkspace } = await import('@/stores/workspace');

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
  apiMock.mockReset();
  useSession.setState({ workspaces: null });
});

const photo = {
  id: 'f1', name: 'IMG_4821.jpg', size_bytes: 512, mime_type: 'image/jpeg',
  extension: 'jpg', region: 'weur', created_at: 1, updated_at: 1,
  current_version: 1, lock_mode: 'none', is_hidden: 0, uploaded_by: 'u1',
  uploader_name: 'User', share_count: 0, comment_count: 0, is_synced: 0,
};
const camera = {
  width: 4032, height: 3024, make: 'Apple', model: 'iPhone 15 Pro', lens: 'iPhone 15 Pro back camera 6.86mm f/1.78',
  focal_length_mm: 6.86, f_number: 1.78, exposure_time: '1/1200', iso: 64,
};

type AlbumRef = { id: string; title: string };
async function mount(opts: { on?: boolean; camera?: unknown; gps?: { latitude: number | null; longitude: number | null }; albums?: AlbumRef[] | (() => AlbumRef[]); albumList?: unknown[]; archiveMode?: 'archive' | 'unarchive'; onClose?: () => void } = {}) {
  const on = opts.on ?? true;
  useWorkspace.setState({ activeId: 'ws_1' });
  useSession.setState({
    user: { id: 'u1' },
    workspaces: [{ id: 'ws_1', name: 'W', slug: 'w', icon_initials: 'W', icon_color: '#000', icon_image_url: null, owner_id: 'u1', role_id: 'r', album_enabled: on ? 1 : 0, e2ee_mode: 0 }],
  } as never);
  apiMock.mockImplementation((p: unknown, init?: unknown) => {
    const path = String(p);
    if (path.startsWith('/api/me/permissions')) {
      return Promise.resolve({ ok: true, user_id: 'u1', role_id: 'r', role_name: 'R', is_builtin: false, root_folder_id: null, root_folder_name: null, permissions: { access_album: true, access_files: true, create_folders: true } });
    }
    if (path.startsWith('/api/files/f1/albums')) return Promise.resolve({ ok: true, albums: (typeof opts.albums === 'function' ? opts.albums() : opts.albums) ?? [] });
    if (path === '/api/files/f1') return Promise.resolve({ ok: true, file: { ...photo, ...opts.gps, camera: opts.camera === undefined ? camera : opts.camera } });
    if (path.startsWith('/api/photos/archive')) return Promise.resolve({ ok: true, changed: 1 });
    if (path.startsWith('/api/albums') && !init) return Promise.resolve({ ok: true, albums: opts.albumList ?? [] });
    if (/^\/api\/albums\/[^/]+\/items$/.test(path)) return Promise.resolve({ ok: true, added: 1 });
    return Promise.resolve({ ok: true, versions: [] });
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onRefresh = vi.fn();
  const onClose = opts.onClose ?? vi.fn();
  await act(async () => {
    root!.render(createElement(QueryClientProvider, { client: qc },
      createElement(MemoryRouter, null,
        createElement(FileViewer, { file: photo as never, files: [photo as never], workspaceId: 'ws_1', onClose, onNavigate: vi.fn(), onRefresh, archiveMode: opts.archiveMode }))));
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
  return { onRefresh, onClose };
}

const text = (sel: string) => container!.querySelector(sel)?.textContent ?? null;

describe('FileViewer Album details', () => {
  it('words the camera block exactly', async () => {
    await mount();
    expect(text('[data-camera-model]')).toBe('Apple iPhone 15 Pro');
    expect(text('[data-camera-lens]')).toBe('iPhone 15 Pro back camera 6.86mm f/1.78');
    expect(text('[data-camera-exposure]')).toBe('ƒ/1.8 · 1/1200 s · ISO 64 · 6.9 mm');
    expect(text('[data-camera-dimensions]')).toBe('4032 × 3024 · 12.2 MP');
  });

  it('hides the camera block when the file has no camera, keeping the actions', async () => {
    await mount({ camera: null });
    expect(container!.querySelector('[data-camera]')).toBeNull();
    expect(container!.querySelector('[data-action="add-to-album"]')).not.toBeNull();
  });

  it('hides rows the camera did not record', async () => {
    await mount({ camera: { ...camera, lens: null, f_number: null, exposure_time: null, iso: null, focal_length_mm: null } });
    expect(container!.querySelector('[data-camera-lens]')).toBeNull();
    expect(container!.querySelector('[data-camera-exposure]')).toBeNull();
    expect(text('[data-camera-dimensions]')).toBe('4032 × 3024 · 12.2 MP');
  });

  it('shows the caption written into the photo, line breaks kept', async () => {
    await mount({ camera: { ...camera, caption: 'Grandma\'s 90th\nRome, May 2026' } });
    const block = container!.querySelector('[data-photo-caption]')!;
    expect(block.textContent).toContain('Caption');
    expect(block.querySelector('p[dir="auto"]')!.textContent).toBe('Grandma\'s 90th\nRome, May 2026');
  });

  it('hides the caption block when the photo carries none', async () => {
    await mount({ camera: { ...camera, caption: null } });
    expect(container!.querySelector('[data-photo-caption]')).toBeNull();
  });

  it('shows where the photo was taken, hemispheres as letters', async () => {
    await mount({ gps: { latitude: -33.856784, longitude: 151.215297 } });
    expect(container!.querySelector('[data-photo-location]')!.textContent).toContain('Location');
    expect(text('[data-photo-coordinates]')).toBe('33.85678° S, 151.21530° E');
  });

  it('hides the location block for a photo without GPS, even with a camera', async () => {
    await mount({ gps: { latitude: null, longitude: null } });
    expect(container!.querySelector('[data-photo-location]')).toBeNull();
    expect(container!.querySelector('[data-camera]')).not.toBeNull();
  });

  it('shows nothing of Album when the switch is off, and asks nothing', async () => {
    await mount({ on: false });
    expect(container!.querySelector('[data-album-details]')).toBeNull();
    expect(apiMock.mock.calls.some(([p]) => String(p).includes('/albums') || String(p) === '/api/files/f1')).toBe(false);
  });

  it('lists the albums the photo is in as links', async () => {
    await mount({ albums: [{ id: 'a1', title: 'Wedding' }, { id: 'a2', title: 'Family' }] });
    const chips = [...container!.querySelectorAll<HTMLAnchorElement>('[data-album-chip]')];
    expect(chips.map((c) => c.textContent)).toEqual(['Wedding', 'Family']);
    expect(chips.map((c) => c.getAttribute('href'))).toEqual(['/album/a1', '/album/a2']);
    expect(text('[data-in-albums] p')).toBe('In albums');
  });

  it('omits the In albums row when the photo is in none', async () => {
    await mount({ albums: [] });
    expect(container!.querySelector('[data-in-albums]')).toBeNull();
  });

  it('opens the Add to album dialog for this photo', async () => {
    await mount();
    await act(async () => { container!.querySelector<HTMLButtonElement>('[data-action="add-to-album"]')!.click(); });
    await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
    expect(document.body.textContent).toContain('New album');
  });

  it('refreshes the In albums chips after Add to album', async () => {
    let added = false;
    await mount({
      albums: () => (added ? [{ id: 'a9', title: 'Trip' }] : []),
      albumList: [{ id: 'a9', title: 'Trip', access: 'owner', count: 0, cover: null }],
    });
    expect(container!.querySelector('[data-in-albums]')).toBeNull();
    await act(async () => { container!.querySelector<HTMLButtonElement>('[data-action="add-to-album"]')!.click(); });
    await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
    const row = [...document.body.querySelectorAll<HTMLButtonElement>('[data-testid="add-to-album-dialog"] li button')].find((b) => b.textContent?.includes('Trip'))!;
    added = true;
    await act(async () => { row.click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
    expect([...container!.querySelectorAll('[data-album-chip]')].map((c) => c.textContent)).toEqual(['Trip']);
  });

  it('archives, refreshes and closes', async () => {
    const { onRefresh, onClose } = await mount();
    await act(async () => { container!.querySelector<HTMLButtonElement>('[data-action="archive"]')!.click(); });
    await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
    const call = apiMock.mock.calls.find(([p]) => String(p).startsWith('/api/photos/archive'));
    expect(call?.[1]).toMatchObject({ method: 'POST' });
    expect(JSON.parse((call![1] as { body: string }).body)).toEqual({ workspace_id: 'ws_1', file_ids: ['f1'] });
    expect(onRefresh).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('offers Unarchive from the Archive page', async () => {
    await mount({ archiveMode: 'unarchive' });
    expect(container!.querySelector('[data-action="archive"]')).toBeNull();
    await act(async () => { container!.querySelector<HTMLButtonElement>('[data-action="unarchive"]')!.click(); });
    await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
    const call = apiMock.mock.calls.find(([p]) => String(p).startsWith('/api/photos/archive'));
    expect(call?.[1]).toMatchObject({ method: 'DELETE' });
  });
});
