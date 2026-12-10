import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act, lazy } from 'react';

// A tab whose chunk never arrives, to see what the pane shows meanwhile.
const NeverLoads = lazy(() => new Promise<never>(() => {}));
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
const uploadMock = vi.fn(() => Promise.resolve({ queued: 1, folders: 0, skipped: 0, hadDirectory: false }));
vi.mock('@/lib/upload-drop', () => ({ uploadFromPicker: (...a: unknown[]) => uploadMock(...(a as [])) }));

const { default: AlbumLayout, albumOnboardedKey, isAlbumEntry, activeAlbumTab } = await import('./layout');
const { default: AlbumsRedirect } = await import('./old-paths-redirect');
const { useWorkspace } = await import('@/stores/workspace');
const { useSession } = await import('@/stores/session');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let photosTotal = 3204;

const ws = (id: string, over: Record<string, unknown> = {}) => ({
  id, name: id, slug: id, icon_initials: 'W', icon_color: '#000', icon_image_url: null, owner_id: 'u1', role_id: 'r',
  album_enabled: 1, e2ee_mode: 0, ...over,
});

beforeEach(() => {
  localStorage.clear();
  photosTotal = 3204;
  uploadMock.mockClear();
  useWorkspace.setState({ activeId: 'ws_1' });
  useSession.setState({ user: { id: 'u1' }, workspaces: [ws('ws_1'), ws('ws_2')] } as never);
  apiMock.mockReset();
  apiMock.mockImplementation((p: unknown) => {
    if (typeof p === 'string' && p.startsWith('/api/me/permissions')) {
      return Promise.resolve({
        ok: true, user_id: 'u1', role_id: 'r', role_name: 'R', is_builtin: false, root_folder_id: null, root_folder_name: null,
        permissions: { access_files: true, access_album: true, delete_own_files: true, upload_files: true },
      });
    }
    if (typeof p === 'string' && p.startsWith('/api/library')) {
      return Promise.resolve({ ok: true, months: [], next_cursor: null, total: photosTotal, counts: {} });
    }
    return Promise.resolve({ ok: true });
  });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  useSession.setState({ workspaces: null });
});

// Permissions, then the photo count: a few macrotask turns settle both.
const flush = async () => {
  for (let i = 0; i < 4; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => { for (let j = 0; j < 10; j++) await Promise.resolve(); });
  }
};

function Where() {
  const loc = useLocation();
  return <p data-testid="where">{loc.pathname}{loc.search}{loc.hash}</p>;
}

type Entry = string | { pathname: string; state?: unknown };
async function mount(path: Entry = '/album/photos') {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
  await act(async () => {
    root!.render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/album" element={<AlbumLayout />}>
              <Route index element={<p>albums page</p>} />
              <Route path="photos" element={<p>photos page</p>} />
              <Route path="archive" element={<p>archive page</p>} />
              <Route path="places" element={<NeverLoads />} />
              <Route path=":id" element={<p>album page</p>} />
              <Route path="albums" element={<AlbumsRedirect />} />
              <Route path="albums/:id" element={<AlbumsRedirect />} />
            </Route>
            <Route path="/integrations/google-takeout" element={<p>takeout page</p>} />
          </Routes>
          <Where />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

async function remount(path?: Entry) {
  act(() => root!.unmount());
  container!.remove();
  root = null;
  await mount(path);
}

const text = () => container!.textContent ?? '';
const where = () => container!.querySelector('[data-testid="where"]')!.textContent;
const tabs = () => [...container!.querySelectorAll<HTMLAnchorElement>('nav[data-album-tabs] a')];
const button = (label: string) => [...container!.querySelectorAll<HTMLElement>('button, a')].find((b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label);

describe('Album shell', () => {
  it('shows the five top tabs, Albums first, Photos lit on /album/photos, once onboarded', async () => {
    localStorage.setItem(albumOnboardedKey('ws_1'), '1');
    await mount('/album/photos');
    expect(tabs().map((a) => a.textContent?.trim())).toEqual(['Albums', 'Photos', 'People', 'Places', 'Archive']);
    expect(tabs().map((a) => a.getAttribute('href'))).toEqual(['/album', '/album/photos', '/album/people', '/album/places', '/album/archive']);
    expect(tabs().map((a) => a.getAttribute('aria-current'))).toEqual([null, 'page', null, null, null]);
    expect(text()).toContain('photos page');
    // The Files bar stays, with Album lit.
    expect([...container!.querySelectorAll('nav button')].some((b) => b.textContent?.trim() === 'Album')).toBe(true);
  });

  it('renders the Albums list on /album with the Albums tab lit', async () => {
    localStorage.setItem(albumOnboardedKey('ws_1'), '1');
    await mount('/album');
    expect(text()).toContain('albums page');
    expect(tabs().map((a) => a.getAttribute('aria-current'))).toEqual(['page', null, null, null, null]);
  });

  it('keeps Albums lit inside one album (/album/:id), and only there besides /album', async () => {
    localStorage.setItem(albumOnboardedKey('ws_1'), '1');
    await mount('/album/alb_1');
    expect(tabs()[0].getAttribute('aria-current')).toBe('page');
    expect(text()).toContain('album page');
    await remount('/album/archive');
    expect(tabs()[0].getAttribute('aria-current')).toBeNull();
    expect(tabs()[4].getAttribute('aria-current')).toBe('page');
  });

  it('knows which tab a path lights', () => {
    expect(activeAlbumTab('/album')).toBe('/album');
    expect(activeAlbumTab('/album/')).toBe('/album');
    expect(activeAlbumTab('/album/alb_1')).toBe('/album');
    expect(activeAlbumTab('/album/photos')).toBe('/album/photos');
    expect(activeAlbumTab('/album/people/setup')).toBe('/album/people');
    expect(activeAlbumTab('/album/places/trip_1')).toBe('/album/places');
    expect(activeAlbumTab('/album/archive')).toBe('/album/archive');
  });

  it('sends the old album paths to the new ones, query and hash kept', async () => {
    localStorage.setItem(albumOnboardedKey('ws_1'), '1');
    await mount('/album/albums/alb_1?from=mail#top');
    expect(where()).toBe('/album/alb_1?from=mail#top');
    expect(text()).toContain('album page');
    await remount('/album/albums');
    expect(where()).toBe('/album');
    expect(text()).toContain('albums page');
  });

  it('says Album is off when the workspace has not switched it on', async () => {
    useSession.setState({ workspaces: [ws('ws_1', { album_enabled: 0 })] } as never);
    await mount('/album/photos');
    expect(tabs()).toEqual([]);
    expect(text()).not.toContain('photos page');
    expect(text()).toContain('Album is not available in this workspace');
  });
});

describe('Album first visit', () => {
  it('shows the first-visit screen with the photo count on the first /album visit', async () => {
    await mount('/album');
    expect(container!.querySelector('h1')!.textContent).toBe('Your photos get a home');
    expect(text()).toContain('We found 3,204 photos already in your Files');
    expect(text()).not.toContain('photos page');
    expect(tabs()).toEqual([]);
    const libCall = apiMock.mock.calls.map(([p]) => String(p)).find((p) => p.startsWith('/api/library'))!;
    const url = new URL(libCall, 'http://x');
    expect(url.searchParams.get('kind')).toBe('photos');
    expect(url.searchParams.get('limit')).toBe('10');
    expect(url.searchParams.get('workspace_id')).toBe('ws_1');
    // The two explainers, and the upload beside the main button.
    expect(text()).toContain('Back up your phone');
    expect(text()).toContain('Move from Google Photos');
    expect(button('Upload photos')).toBeTruthy();
  });

  it('says "Photos from your files" in the chip when there are no photos yet', async () => {
    photosTotal = 0;
    await mount('/album');
    expect(text()).not.toContain('We found');
    expect(container!.querySelector('[data-testid="album-intro-count"]')!.textContent).toBe('Photos from your files');
  });

  it('"Show my photos" goes to the timeline and is never shown again in that workspace', async () => {
    await mount('/album');
    await act(async () => { button('Show my photos')!.click(); });
    await flush();
    expect(where()).toBe('/album/photos');
    expect(text()).toContain('photos page');
    expect(localStorage.getItem(albumOnboardedKey('ws_1'))).toBe('1');
    await remount('/album');
    expect(text()).toContain('albums page');
    expect(text()).not.toContain('Your photos get a home');
  });

  it('has no close button (the main button is the way on), and shows once per workspace', async () => {
    await mount('/album');
    expect(button('Dismiss')).toBeUndefined();
    await act(async () => { button('Show my photos')!.click(); });
    await flush();
    expect(where()).toBe('/album/photos');
    act(() => useWorkspace.setState({ activeId: 'ws_2' }));
    await remount('/album');
    await flush();
    expect(text()).toContain('Your photos get a home');
  });

  it('links Google Photos to the Takeout import and uploads picked files', async () => {
    await mount('/album');
    expect(button('Start the move')!.getAttribute('href')).toBe('/integrations/google-takeout');
    const input = container!.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(['x'], 'a.jpg', { type: 'image/jpeg' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(uploadMock).toHaveBeenCalledWith([file], { workspace_id: 'ws_1', folder_id: null });
  });
});

describe('Album first visit: only on the way in', () => {
  it('knows the way in from a deep link', () => {
    expect(isAlbumEntry('/album')).toBe(true);
    expect(isAlbumEntry('/album/')).toBe(true);
    expect(isAlbumEntry('/album/photos')).toBe(false);
    expect(isAlbumEntry('/album/alb_1')).toBe(false);
  });

  it('opens a deep link to one album straight away and counts it as the visit', async () => {
    await mount('/album/alb_1');
    expect(text()).toContain('album page');
    expect(text()).not.toContain('Your photos get a home');
    expect(localStorage.getItem(albumOnboardedKey('ws_1'))).toBe('1');
    await remount('/album');
    expect(where()).toBe('/album');
    expect(text()).toContain('albums page');
  });

  it('never shows on a link to /album/photos', async () => {
    await mount('/album/photos');
    expect(text()).toContain('photos page');
    expect(text()).not.toContain('Your photos get a home');
  });

  it('offers Continue when there are no photos yet', async () => {
    photosTotal = 0;
    await mount('/album');
    await act(async () => { button('Continue')!.click(); });
    await flush();
    expect(where()).toBe('/album/photos');
    expect(text()).toContain('photos page');
    expect(localStorage.getItem(albumOnboardedKey('ws_1'))).toBe('1');
  });

  it('offers Continue while the count is still loading', async () => {
    const base = apiMock.getMockImplementation()!;
    apiMock.mockImplementation((p: unknown, ...rest: unknown[]) =>
      typeof p === 'string' && p.startsWith('/api/library') ? new Promise(() => {}) : base(p, ...rest));
    await mount('/album');
    expect(text()).not.toContain('We found');
    expect(button('Continue')).toBeTruthy();
  });
});

describe('Album loading', () => {
  it('shows the loading state, not "not available", while permissions load', async () => {
    const base = apiMock.getMockImplementation()!;
    apiMock.mockImplementation((p: unknown, ...rest: unknown[]) =>
      typeof p === 'string' && p.startsWith('/api/me/permissions') ? new Promise(() => {}) : base(p, ...rest));
    await mount('/album/photos');
    expect(container!.querySelector('[data-album-loading]')).not.toBeNull();
    expect(text()).not.toContain('Album is not available in this workspace');
    expect(text()).not.toContain('photos page');
  });

  it('shows an error with Try again, not "not available", when permissions fail to load, and Try again refetches', async () => {
    const base = apiMock.getMockImplementation()!;
    let fail = true;
    const permCalls = () => apiMock.mock.calls.filter(([p]) => typeof p === 'string' && p.startsWith('/api/me/permissions')).length;
    apiMock.mockImplementation((p: unknown, ...rest: unknown[]) =>
      fail && typeof p === 'string' && p.startsWith('/api/me/permissions') ? Promise.reject(new Error('offline')) : base(p, ...rest));
    localStorage.setItem(albumOnboardedKey('ws_1'), '1');
    await mount('/album/photos');
    expect(container!.querySelector('[data-testid="error-state"]')).not.toBeNull();
    expect(text()).not.toContain('Album is not available in this workspace');
    expect(text()).not.toContain('photos page');

    const before = permCalls();
    fail = false;
    await act(async () => { button('Try again')!.click(); });
    await flush();
    expect(permCalls()).toBe(before + 1);
    expect(container!.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(text()).toContain('photos page');
  });

  it('shows the loading state while the workspace list loads', async () => {
    useSession.setState({ workspaces: null } as never);
    await mount('/album/photos');
    expect(container!.querySelector('[data-album-loading]')).not.toBeNull();
    expect(text()).not.toContain('Album is not available in this workspace');
  });
});

describe('AlbumLayout while a tab downloads', () => {
  it('shows the tab skeleton in the pane, with the tabs still in place', async () => {
    await mount('/album/places');
    expect(container!.querySelector('[data-album-tab-loading][aria-busy="true"]')).not.toBeNull();
    expect(container!.querySelector('nav[data-album-tabs] a[aria-current="page"]')!.getAttribute('href')).toBe('/album/places');
  });
});
