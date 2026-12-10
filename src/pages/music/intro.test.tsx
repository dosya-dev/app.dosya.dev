// Music's intro on the way in (pages/music/layout.tsx + components/music/music-onboarding.tsx):
// shown until Listen now is pressed once per workspace, whatever the library holds; Add songs
// only with upload permission, into the Music folder, then the library is re-read.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
const ensureMusicFolder = vi.fn();
const uploadToFolder = vi.fn();
vi.mock('@/lib/music-upload', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/music-upload')>();
  return {
    ...actual,
    ensureMusicFolder: (...a: unknown[]) => ensureMusicFolder(...a),
    uploadToFolder: (...a: unknown[]) => uploadToFolder(...a),
  };
});

const { default: MusicLayout } = await import('./layout');
const { MUSIC_ACCEPT } = await import('@/components/music/music-onboarding');
const { musicIntroSeenKey } = await import('@/lib/music-intro-seen');
const { useWorkspace } = await import('@/stores/workspace');
const { useSession } = await import('@/stores/session');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const ws = (id: string) => ({
  id, name: id, slug: id, icon_initials: 'W', icon_color: '#000', icon_image_url: null, owner_id: 'u1', role_id: 'r',
  music_enabled: 1, e2ee_mode: 0,
});

let songs = 0;
let perms: Record<string, boolean> = {};
let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  localStorage.clear();
  songs = 0;
  perms = { access_files: true, access_music: true, upload_files: true, create_folders: true };
  useWorkspace.setState({ activeId: 'ws_1' });
  useSession.setState({ user: { id: 'u1' }, workspaces: [ws('ws_1')] } as never);
  ensureMusicFolder.mockReset().mockResolvedValue('fold_music');
  uploadToFolder.mockReset().mockResolvedValue(['f1']);
  apiMock.mockReset();
  apiMock.mockImplementation((p: unknown) => {
    const path = String(p);
    if (path.startsWith('/api/me/permissions')) {
      return Promise.resolve({ ok: true, user_id: 'u1', role_id: 'r', role_name: 'R', is_builtin: false, root_folder_id: null, root_folder_name: null, permissions: perms });
    }
    if (path.startsWith('/api/music/home')) {
      return Promise.resolve({ ok: true, recent: [], counts: { songs, favourites: 0, recently_added: 0, most_played: 0, missing_tags: 0 } });
    }
    return Promise.resolve({ ok: true });
  });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  useSession.setState({ workspaces: null });
  vi.useRealTimers();
});

// Busy machines run these slowly: room for the page's few async reads.
vi.setConfig({ testTimeout: 20_000 });

const flush = async () => {
  for (let i = 0; i < 4; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => { for (let j = 0; j < 10; j++) await Promise.resolve(); });
  }
};

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.pathname + l.search}</output>;
}

async function mount(path = '/music/listen') {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/music" element={<MusicLayout />}>
              <Route index element={<Navigate to="/music/listen" replace />} />
              <Route path="listen" element={<p>listen page</p>} />
              <Route path="playlists" element={<p>playlists page</p>} />
            </Route>
          </Routes>
          <Where />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

const q = <T extends Element = HTMLElement>(sel: string) => container!.querySelector<T>(sel);
const intro = () => q('[data-testid="music-intro"]');
const tabs = () => q('nav[data-music-tabs]');
const homeCalls = () => apiMock.mock.calls.filter((c) => String(c[0]).startsWith('/api/music/home')).length;

describe('Music intro', () => {
  it('first visit shows the intro in place of the tabs', async () => {
    await mount('/music/listen');
    expect(intro()).not.toBeNull();
    expect(tabs()).toBeNull();
    expect(container!.textContent).toContain('All your music in one place');
    expect(container!.textContent).toContain('Already have songs in Files? They show up here on their own.');
    expect(container!.textContent).toContain('Supported formats: MP3, M4A, AAC, FLAC, WAV, OGG, Opus, AIFF, WMA, MKA');
    expect(q('[data-testid="music-intro-open-files"]')!.getAttribute('href')).toBe('/files');
    // No "Not now": Listen now is the one way on.
    expect(q('[data-testid="music-intro-listen"]')!.textContent).toBe('Listen now');
  });

  it('shows on first visit even when the library already has songs', async () => {
    songs = 12;
    await mount('/music');
    expect(intro()).not.toBeNull();
  });

  it('Listen now marks it seen and opens the normal page', async () => {
    await mount('/music');
    await act(async () => { q<HTMLButtonElement>('[data-testid="music-intro-listen"]')!.click(); });
    await flush();
    expect(localStorage.getItem(musicIntroSeenKey('ws_1'))).toBe('1');
    expect(intro()).toBeNull();
    expect(tabs()).not.toBeNull();
    expect(container!.textContent).toContain('listen page');
    expect(q('[data-testid="where"]')!.textContent).toBe('/music/listen');
  });

  it('once seen, an empty library shows the normal page, not the intro', async () => {
    localStorage.setItem(musicIntroSeenKey('ws_1'), '1');
    await mount('/music/listen');
    expect(intro()).toBeNull();
    expect(container!.textContent).toContain('listen page');
  });

  it('is per workspace', async () => {
    localStorage.setItem(musicIntroSeenKey('ws_other'), '1');
    await mount('/music/listen');
    expect(intro()).not.toBeNull();
  });

  it('a deep link to another tab opens that tab and does not count as seen', async () => {
    await mount('/music/playlists');
    expect(intro()).toBeNull();
    expect(container!.textContent).toContain('playlists page');
    expect(localStorage.getItem(musicIntroSeenKey('ws_1'))).toBeNull();
  });

  it('?intro=1 opens it again, and Listen now drops the parameter', async () => {
    localStorage.setItem(musicIntroSeenKey('ws_1'), '1');
    await mount('/music/listen?intro=1');
    expect(intro()).not.toBeNull();
    await act(async () => { q<HTMLButtonElement>('[data-testid="music-intro-listen"]')!.click(); });
    await flush();
    expect(intro()).toBeNull();
    expect(q('[data-testid="where"]')!.textContent).toBe('/music/listen');
  });

  it('hides Add songs without upload permission and keeps Open Files', async () => {
    perms = { access_files: true, access_music: true, upload_files: false };
    await mount();
    expect(q('[data-testid="music-intro-add-songs"]')).toBeNull();
    expect(q('[data-testid="music-intro-add-songs-input"]')).toBeNull();
    expect(q('[data-testid="music-intro-listen"]')).not.toBeNull();
    expect(q('[data-testid="music-intro-open-files"]')).not.toBeNull();
  });

  it('Add songs opens an audio-only picker', async () => {
    await mount();
    const input = q<HTMLInputElement>('[data-testid="music-intro-add-songs-input"]')!;
    expect(input.type).toBe('file');
    expect(input.multiple).toBe(true);
    expect(input.accept).toBe(MUSIC_ACCEPT);
    expect(input.accept).toContain('audio/*');
    const click = vi.spyOn(input, 'click').mockImplementation(() => {});
    await act(async () => { q<HTMLButtonElement>('[data-testid="music-intro-add-songs"]')!.click(); });
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('uploads the picked songs into the Music folder, then re-reads the library until one counts', async () => {
    await mount();
    const input = q<HTMLInputElement>('[data-testid="music-intro-add-songs-input"]')!;
    const song = new File(['x'], 'one.mp3', { type: 'audio/mpeg' });
    const notSong = new File(['x'], 'notes.txt', { type: 'text/plain' });
    Object.defineProperty(input, 'files', { value: [song, notSong], configurable: true });
    const before = homeCalls();
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await flush();
    expect(ensureMusicFolder).toHaveBeenCalledWith('ws_1');
    expect(uploadToFolder).toHaveBeenCalledTimes(1);
    const [files, wsId, folderId] = uploadToFolder.mock.calls[0] as [File[], string, string];
    expect(files.map((f) => f.name)).toEqual(['one.mp3']);
    expect(wsId).toBe('ws_1');
    expect(folderId).toBe('fold_music');
    // The upload refreshed the library, and the page now says it is reading the new songs.
    expect(homeCalls()).toBeGreaterThan(before);
    expect(q('[data-testid="music-intro-status"]')!.textContent).toContain('We’re reading your songs…');
  });

  it('without create-folders permission uploads where an upload would land anyway', async () => {
    perms = { access_files: true, access_music: true, upload_files: true, create_folders: false };
    await mount();
    const input = q<HTMLInputElement>('[data-testid="music-intro-add-songs-input"]')!;
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'a.flac')], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await flush();
    expect(ensureMusicFolder).not.toHaveBeenCalled();
    expect(uploadToFolder.mock.calls[0][2]).toBeNull();
  });

  it('fills the content area: full-height column, growing hero, explainers at the bottom', async () => {
    await mount();
    const rootEl = intro()!;
    expect(rootEl.className).toContain('h-full');
    const column = q('[data-testid="music-intro-column"]')!;
    expect(column.className).toContain('min-h-full');
    expect(column.className).toContain('flex-col');
    expect(q('[data-testid="music-intro-hero"]')!.className).toContain('flex-1');
    expect(q('[data-testid="music-intro-explainers"]')!.className).toContain('shrink-0');
    expect(column.lastElementChild).toBe(q('[data-testid="music-intro-explainers"]'));
    // The pictures scale with the window height; the explainer ones drop out on a short window.
    const arts = [...container!.querySelectorAll('[data-music-art]')];
    expect(arts).toHaveLength(3);
    expect(arts[0].className).toContain('h-[clamp(220px,38vh,360px)]');
    for (const a of arts.slice(1)) {
      expect(a.className).toContain('h-[clamp(140px,24vh,240px)]');
      expect(a.className).toContain('[@media(max-height:680px)]:hidden');
    }
  });

  it('hides every picture from screen readers', async () => {
    await mount();
    const arts = [...container!.querySelectorAll('[data-music-art]')];
    expect(arts.length).toBe(3);
    for (const a of arts) expect(a.getAttribute('aria-hidden')).toBe('true');
    expect(q('h1')!.textContent).toBe('All your music in one place');
    expect([...container!.querySelectorAll('h2')].map((h) => h.textContent)).toEqual(['Albums and artists from your tags', 'Play anywhere']);
  });
});
