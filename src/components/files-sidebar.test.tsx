import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act, Profiler } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

function SidebarWhere() { return <span hidden data-testid="where">{useLocation().pathname}</span>; }

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { FilesSidebar } = await import('./files-sidebar');
const { useWorkspace } = await import('@/stores/workspace');
const { useSession } = await import('@/stores/session');
const { useMusicPlayer } = await import('@/stores/music-player');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  useWorkspace.setState({ activeId: 'ws_1' });
});

// The sidebar renders on three pages (/files, /file-requests, /map), but its
// active states used to come from the ?filter= param alone - so on
// /file-requests the "All" row lit up and "File requests" stayed muted, and the
// sidebar pointed at a page the user was not on.
describe('FilesSidebar active states', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  afterEach(() => {
    if (root) act(() => root!.unmount());
    container?.remove();
    root = null;
    container = null;
    apiMock.mockReset();
  });

  async function render(path: string, permissions?: Record<string, boolean>) {
    // The sidebar asks /api/me/permissions to decide whether to show the
    // Deleted row. With no map given, usePermissions answers optimistically
    // (every door open), which keeps the active-state cases below unchanged.
    apiMock.mockImplementation((p: unknown) => {
      if (permissions && typeof p === 'string' && p.startsWith('/api/me/permissions')) {
        return Promise.resolve({
          ok: true, user_id: 'u1', role_id: 'role_under_test', role_name: 'Role', is_builtin: false,
          root_folder_id: null, root_folder_name: null, permissions,
        });
      }
      return Promise.resolve({ ok: true });
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={[path]}>
            <FilesSidebar onFilterChange={() => {}} onFavouriteClick={() => {}} onGroupClick={() => {}} />
            <SidebarWhere />
          </MemoryRouter>
        </QueryClientProvider>,
      );
      await Promise.resolve();
    });
    if (permissions) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  }

  const hasNavButton = (label: string) =>
    [...container!.querySelectorAll('button')].some((b) => b.textContent?.trim().startsWith(label));

  // The Deleted row opens GET /api/files?deleted=1, which the server refuses
  // to a role holding neither delete permission (there is nothing such a role
  // could do in the trash). The row follows the same split.
  it('hides Deleted from a role with neither delete permission', async () => {
    await render('/files', {});
    expect(hasNavButton('All')).toBe(true);
    expect(hasNavButton('Deleted')).toBe(false);
  });

  it('shows Deleted to a role with delete_own_files', async () => {
    await render('/files', { delete_own_files: true });
    expect(hasNavButton('Deleted')).toBe(true);
  });

  it('shows Deleted to a role with delete_any_file', async () => {
    await render('/files', { delete_any_file: true });
    expect(hasNavButton('Deleted')).toBe(true);
  });

  function navButton(label: string): HTMLButtonElement {
    const btn = [...container!.querySelectorAll('button')].find(
      (b) => b.textContent?.trim().startsWith(label),
    );
    expect(btn, `button "${label}"`).toBeTruthy();
    return btn as HTMLButtonElement;
  }

  const isActive = (b: HTMLButtonElement) => b.className.includes('bg-muted') && b.className.includes('font-semibold');

  it('on /file-requests, File requests is the one active row', async () => {
    await render('/file-requests');
    expect(isActive(navButton('File requests'))).toBe(true);
    expect(isActive(navButton('All'))).toBe(false);
  });

  it('a request detail page keeps File requests active', async () => {
    await render('/file-requests/req_1');
    expect(isActive(navButton('File requests'))).toBe(true);
  });

  it('on /map, Map is the one active row', async () => {
    await render('/map');
    expect(isActive(navButton('Map'))).toBe(true);
    expect(isActive(navButton('All'))).toBe(false);
    expect(isActive(navButton('File requests'))).toBe(false);
  });

  it('on /files the filter rows still work as before', async () => {
    await render('/files?filter=documents');
    expect(isActive(navButton('Documents'))).toBe(true);
    expect(isActive(navButton('All'))).toBe(false);
    expect(isActive(navButton('File requests'))).toBe(false);

    await act(async () => root!.unmount());
    container!.remove();
    await render('/files');
    expect(isActive(navButton('All'))).toBe(true);
  });
});

// Personas sits after Images and before Shared and lights on /personas and its
// persona pages. It runs on each member's own device, free on every plan, so
// the row shows for every role that may see files, with no server check.
describe('FilesSidebar Personas row', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  afterEach(() => {
    if (root) act(() => root!.unmount());
    container?.remove();
    root = null;
    container = null;
    apiMock.mockReset();
    localStorage.clear();
  });

  async function render(path: string, opts: { permissions?: Record<string, boolean> } = {}) {
    useWorkspace.setState({ activeId: 'ws_1' });
    useSession.setState({ user: { id: 'u1' } } as never);
    const permissions = opts.permissions ?? { access_files: true, delete_own_files: true };
    apiMock.mockImplementation((p: unknown) => {
      if (typeof p === 'string' && p.startsWith('/api/me/permissions')) {
        return Promise.resolve({
          ok: true, user_id: 'u1', role_id: 'role_under_test', role_name: 'Role', is_builtin: false,
          root_folder_id: null, root_folder_name: null, permissions,
        });
      }
      return Promise.resolve({ ok: true });
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={[path]}>
            <FilesSidebar onFilterChange={() => {}} onFavouriteClick={() => {}} onGroupClick={() => {}} />
            <SidebarWhere />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
  }

  const personasAsked = () => apiMock.mock.calls.some(([p]) => typeof p === 'string' && p.includes('/personas'));
  const rowLabels = () => [...container!.querySelectorAll('nav button')].map((b) => b.querySelector('span.truncate')?.textContent?.trim());
  const personasRow = () => [...container!.querySelectorAll<HTMLButtonElement>('nav button')].find((b) => b.textContent?.includes('Personas'))!;
  const isActive = (b: HTMLButtonElement) => b.className.includes('bg-muted') && b.className.includes('font-semibold');

  it('shows the row for a role that may see files, without asking the server, and with no New badge', async () => {
    await render('/files');
    expect(rowLabels()).toContain('Personas');
    expect(personasAsked()).toBe(false);
    expect(personasRow().textContent).not.toContain('New');
  });

  it('has no row for a role without access_files', async () => {
    await render('/file-requests', { permissions: { access_files: false } });
    expect(personasAsked()).toBe(false);
    expect(rowLabels()).not.toContain('Personas');
  });

  it('renders Personas between Images and Shared', async () => {
    await render('/files');
    const labels = rowLabels();
    const at = labels.indexOf('Personas');
    expect(at).toBeGreaterThan(0);
    expect(labels[at - 1]).toBe('Images');
    expect(labels[at + 1]).toBe('Shared');
  });

  it('is active on /personas and on a persona page, and nowhere else', async () => {
    await render('/personas');
    expect(isActive(personasRow())).toBe(true);
    await act(async () => root!.unmount());
    container!.remove();
    await render('/personas/p1');
    expect(isActive(personasRow())).toBe(true);
    await act(async () => root!.unmount());
    container!.remove();
    await render('/files');
    expect(isActive(personasRow())).toBe(false);
  });
});

// Album sits right after Personas, lights on /album and every page under it,
// and shows only where Album is open: the workspace switch on, not end-to-end
// encrypted, and the role holding access_album (useAlbumEnabled).
describe('FilesSidebar Album row', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  afterEach(() => {
    if (root) act(() => root!.unmount());
    container?.remove();
    root = null;
    container = null;
    apiMock.mockReset();
    localStorage.clear();
    useSession.setState({ workspaces: null });
  });

  async function render(path: string, opts: { permissions?: Record<string, boolean>; ws?: Record<string, unknown> } = {}) {
    useWorkspace.setState({ activeId: 'ws_1' });
    useSession.setState({
      user: { id: 'u1' },
      workspaces: [{ id: 'ws_1', name: 'W', slug: 'w', icon_initials: 'W', icon_color: '#000', icon_image_url: null, owner_id: 'u1', role_id: 'r', album_enabled: 1, e2ee_mode: 0, ...opts.ws }],
    } as never);
    const permissions = opts.permissions ?? { access_files: true, access_album: true, delete_own_files: true };
    apiMock.mockImplementation((p: unknown) => {
      if (typeof p === 'string' && p.startsWith('/api/me/permissions')) {
        return Promise.resolve({
          ok: true, user_id: 'u1', role_id: 'role_under_test', role_name: 'Role', is_builtin: false,
          root_folder_id: null, root_folder_name: null, permissions,
        });
      }
      return Promise.resolve({ ok: true });
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={[path]}>
            <FilesSidebar onFilterChange={() => {}} onFavouriteClick={() => {}} onGroupClick={() => {}} />
            <SidebarWhere />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
  }

  const rowLabels = () => [...container!.querySelectorAll('nav button')].map((b) => b.querySelector('span.truncate')?.textContent?.trim());
  const albumRow = () => [...container!.querySelectorAll<HTMLButtonElement>('nav button')].find((b) => b.querySelector('span.truncate')?.textContent?.trim() === 'Album');
  const isActive = (b: HTMLButtonElement) => b.className.includes('bg-muted') && b.className.includes('font-semibold');

  it('renders Album right after Personas when Album is open', async () => {
    await render('/files');
    const labels = rowLabels();
    const at = labels.indexOf('Album');
    expect(at).toBeGreaterThan(0);
    expect(labels[at - 1]).toBe('Personas');
    expect(labels[at + 1]).toBe('Shared');
  });

  it('has no row when the workspace switch is off', async () => {
    await render('/files', { ws: { album_enabled: 0 } });
    expect(albumRow()).toBeUndefined();
  });

  it('has no row in an end-to-end encrypted workspace', async () => {
    await render('/files', { ws: { e2ee_mode: 1 } });
    expect(albumRow()).toBeUndefined();
  });

  it('has no row for a role without access_album', async () => {
    await render('/files', { permissions: { access_files: true, access_album: false } });
    expect(albumRow()).toBeUndefined();
  });

  it('goes to /album (the Albums list)', async () => {
    await render('/files');
    await act(async () => { albumRow()!.click(); });
    expect(container!.querySelector('[data-testid="where"]')!.textContent).toBe('/album');
    expect(isActive(albumRow()!)).toBe(true);
  });

  it('is active on /album and the pages under it, and nowhere else', async () => {
    for (const path of ['/album', '/album/photos', '/album/alb_1', '/album/archive']) {
      await render(path);
      expect(isActive(albumRow()!), path).toBe(true);
      await act(async () => root!.unmount());
      container!.remove();
      root = null;
    }
    await render('/personas');
    expect(isActive(albumRow()!)).toBe(false);
  });
});

// Music sits right after Album and shows only where useMusicStatus is on.
describe('FilesSidebar Music row', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  afterEach(() => {
    if (root) act(() => root!.unmount());
    container?.remove();
    root = null;
    container = null;
    apiMock.mockReset();
    localStorage.clear();
    useSession.setState({ workspaces: null });
  });

  async function render(path: string, opts: { permissions?: Record<string, boolean>; ws?: Record<string, unknown> } = {}) {
    useWorkspace.setState({ activeId: 'ws_1' });
    useSession.setState({
      user: { id: 'u1' },
      workspaces: [{ id: 'ws_1', name: 'W', slug: 'w', icon_initials: 'W', icon_color: '#000', icon_image_url: null, owner_id: 'u1', role_id: 'r', album_enabled: 1, music_enabled: 1, e2ee_mode: 0, ...opts.ws }],
    } as never);
    const permissions = opts.permissions ?? { access_files: true, access_album: true, access_music: true, delete_own_files: true };
    apiMock.mockImplementation((p: unknown) => {
      if (typeof p === 'string' && p.startsWith('/api/me/permissions')) {
        return Promise.resolve({
          ok: true, user_id: 'u1', role_id: 'role_under_test', role_name: 'Role', is_builtin: false,
          root_folder_id: null, root_folder_name: null, permissions,
        });
      }
      return Promise.resolve({ ok: true });
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={[path]}>
            <Profiler id="sidebar" onRender={() => { sidebarRenders += 1; }}>
              <FilesSidebar onFilterChange={() => {}} onFavouriteClick={() => {}} onGroupClick={() => {}} />
            </Profiler>
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
  }
  let sidebarRenders = 0;

  const rowLabels = () => [...container!.querySelectorAll('nav button')].map((b) => b.querySelector('span.truncate')?.textContent?.trim());
  const musicRow = () => [...container!.querySelectorAll<HTMLButtonElement>('nav button')].find((b) => b.querySelector('span.truncate')?.textContent?.trim() === 'Music');
  const isActive = (b: HTMLButtonElement) => b.className.includes('bg-muted') && b.className.includes('font-semibold');

  it('renders Music right after Album when Music is on', async () => {
    await render('/files');
    const labels = rowLabels();
    const at = labels.indexOf('Music');
    expect(at).toBeGreaterThan(0);
    expect(labels[at - 1]).toBe('Album');
  });

  it('has no row when the switch is off, the workspace is encrypted, or access_music is missing', async () => {
    await render('/files', { ws: { music_enabled: 0 } });
    expect(musicRow()).toBeUndefined();
    await act(async () => root!.unmount()); container!.remove(); root = null;
    await render('/files', { ws: { e2ee_mode: 1 } });
    expect(musicRow()).toBeUndefined();
    await act(async () => root!.unmount()); container!.remove(); root = null;
    await render('/files', { permissions: { access_files: true, access_album: true, access_music: false } });
    expect(musicRow()).toBeUndefined();
  });

  it('is active on /music pages and nowhere else', async () => {
    for (const path of ['/music', '/music/listen', '/music/lists/ml_1']) {
      await render(path);
      expect(isActive(musicRow()!), path).toBe(true);
      await act(async () => root!.unmount()); container!.remove(); root = null;
    }
    await render('/album');
    expect(isActive(musicRow()!)).toBe(false);
  });

  // The now-playing equaliser rides at the inline end of the Music row.
  describe('now playing', () => {
    const track = { fileId: 'f1', name: 'a.mp3', title: 'Song', artist: 'A', durationMs: 1000 } as never;
    afterEach(() => {
      useMusicPlayer.setState({ queue: [], index: 0, playing: false, position: 0 });
      document.documentElement.removeAttribute('dir');
    });
    const bars = () => musicRow()!.querySelector<HTMLElement>('[data-testid="now-playing-bars"]');

    it('is absent with nothing loaded, bouncing while playing, still while paused', async () => {
      await render('/files');
      expect(bars()).toBeNull();
      await act(async () => { useMusicPlayer.setState({ queue: [track], index: 0, playing: true }); });
      expect(bars()!.dataset.state).toBe('playing');
      expect(musicRow()!.querySelector('.sr-only')!.textContent).toBe('Playing');
      await act(async () => { useMusicPlayer.setState({ playing: false }); });
      expect(bars()!.dataset.state).toBe('paused');
      expect(musicRow()!.textContent!.trim()).toBe('Music');
    });

    it('sits after the label at the inline end, with logical classes only, in RTL too', async () => {
      document.documentElement.setAttribute('dir', 'rtl');
      useMusicPlayer.setState({ queue: [track], index: 0, playing: true });
      await render('/files');
      const row = musicRow()!;
      expect(row.lastElementChild).toBe(bars());
      expect(row.querySelector('span.truncate')!.className).toContain('flex-1');
      const classes = [row, ...row.querySelectorAll('*')].map((el) => el.getAttribute('class') ?? '').join(' ');
      expect(classes).not.toMatch(/(^|\s)(left|right|ml|mr|pl|pr)-/);
    });

    it('keeps its place in the icon rail without renaming the row', async () => {
      localStorage.setItem('dosya_fs_sidebar_collapsed', '1');
      useMusicPlayer.setState({ queue: [track], index: 0, playing: true });
      await render('/files');
      const row = [...container!.querySelectorAll<HTMLButtonElement>('nav button')].find((b) => b.title === 'Music')!;
      const b = row.querySelector<HTMLElement>('[data-testid="now-playing-bars"]')!;
      expect(b.className).toContain('absolute');
      expect(b.className).toContain('end-1');
      expect(row.className).toContain('relative');
      // Accessible name: "Music", then "Playing" - not "Playing" alone.
      expect([...row.querySelectorAll('.sr-only')].map((s) => s.textContent)).toEqual(['Music', 'Playing']);
    });

    it('does not re-render the sidebar on playback time updates', async () => {
      useMusicPlayer.setState({ queue: [track], index: 0, playing: true });
      await render('/files');
      const before = sidebarRenders;
      await act(async () => {
        for (let i = 1; i <= 50; i++) useMusicPlayer.setState({ position: i, duration: 100 });
      });
      expect(sidebarRenders).toBe(before);
    });
  });
});
