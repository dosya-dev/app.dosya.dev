import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
vi.mock('@/components/file-preview-image', () => ({ FilePreviewImage: () => <span data-testid="cover" /> }));

const { default: AlbumsPage, filterAlbums } = await import('./albums');
const { dateRange } = await import('@/lib/album-summary');
const { chipFromParam } = await import('./photos');
const { useWorkspace } = await import('@/stores/workspace');
const { useSession } = await import('@/stores/session');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const album = (id: string, over: Record<string, unknown> = {}) => ({
  id, title: id, description: null, access: 'owner', created_by: 'u_me', owner_name: 'Me', cover: null, count: 3,
  member_count: 0, is_shared: false, from: null, to: null, home_folder_id: 'fo_1', ...over,
});

let ALBUMS: ReturnType<typeof album>[] = [];
const BASE = [
  album('Private trip'),
  album('Family', { is_shared: true, member_count: 2 }),
  album('From Can', { access: 'viewer', created_by: 'u_can', owner_name: 'Can Demir', is_shared: true, member_count: 1 }),
];

let perms: Record<string, boolean> = { create_folders: true, access_album: true };
let former: unknown[] = [];
let root: Root | null = null;
let container: HTMLDivElement | null = null;
let location = '';

function LocationProbe() {
  const loc = useLocation();
  location = loc.pathname + loc.search;
  return null;
}

beforeEach(() => {
  perms = { create_folders: true, access_album: true };
  former = [];
  ALBUMS = BASE;
  location = '';
  useWorkspace.setState({ activeId: 'ws_1' });
  useSession.setState({ workspaces: [{ id: 'ws_1', role_id: 'role_member' } as never] });
  apiMock.mockReset();
  apiMock.mockImplementation((p: string, init?: RequestInit) => {
    if (p.startsWith('/api/me/permissions')) return Promise.resolve({ ok: true, user_id: 'u_me', role_id: 'role_member', permissions: perms });
    if (p.startsWith('/api/albums/former-members')) return Promise.resolve({ ok: true, albums: former });
    if (p.startsWith('/api/albums?')) return Promise.resolve({ ok: true, albums: ALBUMS });
    if (p === '/api/albums' && init?.method === 'POST') return Promise.resolve({ ok: true, album: { id: 'alb_new', title: 'Trip' } });
    return Promise.resolve({ ok: true });
  });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
});

const flush = async () => {
  for (let i = 0; i < 4; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => { for (let j = 0; j < 10; j++) await Promise.resolve(); });
  }
};

async function mount(url = '/album') {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
  await act(async () => {
    root!.render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path="*" element={<><AlbumsPage /><LocationProbe /></>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

const q = (sel: string) => document.body.querySelector<HTMLElement>(sel);
const qa = (sel: string) => [...document.body.querySelectorAll<HTMLElement>(sel)];
const click = async (el: Element | null) => {
  expect(el).not.toBeNull();
  await act(async () => { (el as HTMLElement).click(); });
  await flush();
};
const type = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const cardTitles = () => qa('[data-album]').map((a) => a.getAttribute('data-album'));

describe('Albums page', () => {
  it('shows the three tabs and filters Shared with me and Only me', async () => {
    await mount();
    expect(qa('[role="tab"]').map((x) => x.getAttribute('data-tab'))).toEqual(['all', 'shared', 'mine']);
    expect(cardTitles()).toEqual(['Private trip', 'Family', 'From Can']);

    await click(q('[data-tab="mine"]'));
    expect(q('[data-tab="mine"]')!.getAttribute('aria-selected')).toBe('true');
    expect(cardTitles()).toEqual(['Private trip']);

    await click(q('[data-tab="shared"]'));
    expect(cardTitles()).toEqual(['From Can']);
  });

  describe('kinds', () => {
    const KINDS = [
      album('Gal', { layout: 'gallery' }),
      album('Old row'),
      album('Crete', { layout: 'trip' }),
      album('Alps', { layout: 'trip', access: 'viewer', created_by: 'u_can', is_shared: true }),
      album('Year', { layout: 'story' }),
    ];
    const chips = () => qa('[data-kind-chip]').map((c) => `${c.getAttribute('data-kind-chip')}:${c.textContent!.replace(/\D+/g, '')}`);

    it('shows a kind badge on every card; a row without layout reads Gallery', async () => {
      ALBUMS = KINDS;
      await mount();
      const badge = (id: string) => q(`[data-album="${id}"] [data-layout-badge]`)!.getAttribute('data-layout-badge');
      expect(badge('Gal')).toBe('gallery');
      expect(badge('Old row')).toBe('gallery');
      expect(badge('Crete')).toBe('trip');
      expect(badge('Year')).toBe('story');
      expect(q('[data-album="Year"] [data-layout-badge]')!.textContent).toBe('Story');
    });

    it('lists All, Galleries, Trips, Stories, Boards with counts for the current tab, zero chips included', async () => {
      ALBUMS = KINDS;
      await mount();
      expect(qa('[data-kind-chip]').map((c) => c.textContent!.replace(/\d+/g, '').trim())).toEqual(['All', 'Galleries', 'Trips', 'Stories', 'Boards']);
      expect(chips()).toEqual(['all:5', 'gallery:2', 'trip:2', 'story:1', 'board:0']);
      await click(q('[data-tab="shared"]'));
      expect(chips()).toEqual(['all:1', 'gallery:0', 'trip:1', 'story:0', 'board:0']);
    });

    it('clicking Trips sets ?kind=trip and lists only trips; All clears it', async () => {
      ALBUMS = KINDS;
      await mount();
      await click(q('[data-kind-chip="trip"]'));
      expect(location).toBe('/album?kind=trip');
      expect(cardTitles()).toEqual(['Crete', 'Alps']);
      expect(q('[data-kind-chip="trip"]')!.getAttribute('aria-pressed')).toBe('true');
      await click(q('[data-kind-chip="all"]'));
      expect(location).toBe('/album');
      expect(cardTitles()).toHaveLength(5);
    });

    it('starts on Stories when loaded with ?kind=story, and ignores an unknown kind', async () => {
      ALBUMS = KINDS;
      await mount('/album?kind=story');
      expect(cardTitles()).toEqual(['Year']);
      expect(q('[data-kind-chip="story"]')!.getAttribute('aria-pressed')).toBe('true');
      act(() => root!.unmount()); container!.remove(); root = null;
      await mount('/album?kind=bogus');
      expect(cardTitles()).toHaveLength(5);
      expect(q('[data-kind-chip="all"]')!.getAttribute('aria-pressed')).toBe('true');
    });

    it('an empty kind shows a count of 0 and the empty state', async () => {
      ALBUMS = KINDS;
      await mount('/album?kind=board');
      expect(cardTitles()).toEqual([]);
      expect(q('[data-kind-chip="board"]')!.textContent).toContain('0');
      expect(document.body.textContent).toContain('No boards yet');
      expect(document.body.textContent).not.toContain('No albums yet');
      // One New album, the empty state's own: the header's steps aside.
      expect(q('[data-testid="empty-state-actions"] [data-testid="new-album-empty"]')).not.toBeNull();
      expect(q('[data-testid="new-album"]')).toBeNull();
      expect(document.querySelectorAll('[data-testid^="new-album"]')).toHaveLength(1);
    });

    it('the empty kind\'s New album opens the create dialog', async () => {
      ALBUMS = KINDS;
      await mount('/album?kind=board');
      await click(q('[data-testid="new-album-empty"]'));
      expect(q('[data-testid="create-album-dialog"]')).not.toBeNull();
    });

    it('a kind with albums keeps the header New album', async () => {
      ALBUMS = KINDS;
      await mount('/album?kind=story');
      expect(q('[data-testid="new-album"]')).not.toBeNull();
      expect(q('[data-testid="new-album-empty"]')).toBeNull();
    });

    it('an empty kind offers New album only to a role that can create', async () => {
      ALBUMS = KINDS;
      perms = { create_folders: false, access_album: true };
      await mount('/album?kind=board');
      expect(document.body.textContent).toContain('No boards yet');
      expect(q('[data-testid="new-album"]')).toBeNull();
      expect(q('[data-testid="new-album-empty"]')).toBeNull();
    });

    it('All with no albums keeps No albums yet', async () => {
      ALBUMS = [];
      await mount();
      expect(document.body.textContent).toContain('No albums yet');
    });
  });

  it('tags the unshared own album "Only you see this album" and marks shared ones', async () => {
    await mount();
    const priv = q('[data-album="Private trip"]')!;
    expect(priv.querySelector('[data-tag="private"]')!.textContent).toContain('Only you see this album');
    expect(q('[data-album="Family"] [data-tag="shared"]')).not.toBeNull();
    expect(q('[data-album="Family"] [data-tag="private"]')).toBeNull();
    // Someone else's album shows its owner's initials.
    expect(q('[data-album="From Can"] [data-tag="shared"]')!.textContent).toContain('CD');
    expect(document.body.textContent).not.toMatch(/these photos/i);
  });

  it('links the Made for you tiles to the Photos timeline with the chip preselected', async () => {
    await mount();
    expect(qa('[data-smart]').map((a) => a.getAttribute('href'))).toEqual([
      '/album/photos?filter=favourites', '/album/photos?filter=videos', '/album/photos?filter=live', '/album/photos?filter=screenshots',
    ]);
    expect(chipFromParam('videos')).toBe('videos');
    expect(chipFromParam('screenshots')).toBe('screenshots');
    expect(chipFromParam('bogus')).toBe('all');
    expect(chipFromParam(null)).toBe('all');
  });

  it('creates an album with its title and description, then opens it', async () => {
    await mount();
    await click(q('[data-testid="new-album"]'));
    const dialog = q('[data-testid="create-album-dialog"]')!;
    expect(dialog.textContent).toContain('Only you see this album until you share it');
    await type(dialog.querySelector<HTMLInputElement>('#create-album-title')!, '  Trip  ');
    await type(dialog.querySelector<HTMLTextAreaElement>('#create-album-description')!, 'Summer');
    await click(dialog.querySelector('button[type="submit"]'));

    const post = apiMock.mock.calls.find((c) => c[0] === '/api/albums' && (c[1] as RequestInit)?.method === 'POST')!;
    expect(JSON.parse((post[1] as RequestInit).body as string)).toEqual({ workspace_id: 'ws_1', title: 'Trip', description: 'Summer', layout: 'gallery' });
    expect(location).toBe('/album/alb_new');
  });

  const radios = () => qa('[data-testid="create-album-dialog"] [role="radio"]');
  const postBody = () => {
    const post = apiMock.mock.calls.find((c) => c[0] === '/api/albums' && (c[1] as RequestInit)?.method === 'POST')!;
    return JSON.parse((post[1] as RequestInit).body as string);
  };

  it('opens New album with Gallery checked, and the kind chosen decides the button, placeholder and layout sent', async () => {
    await mount();
    await click(q('[data-testid="new-album"]'));
    const dialog = q('[data-testid="create-album-dialog"]')!;
    expect(radios().map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false', 'false']);
    expect(dialog.querySelector('button[type="submit"]')!.textContent).toBe('Create gallery');
    expect(dialog.querySelector<HTMLInputElement>('#create-album-title')!.placeholder).toBe('Family 2026');
    await click(radios()[1]);
    expect(radios()[1].getAttribute('aria-checked')).toBe('true');
    expect(dialog.querySelector('button[type="submit"]')!.textContent).toBe('Create trip');
    expect(dialog.querySelector<HTMLInputElement>('#create-album-title')!.placeholder).toBe('Aegean road trip');
    await type(dialog.querySelector<HTMLInputElement>('#create-album-title')!, 'Crete');
    await click(dialog.querySelector('button[type="submit"]'));
    expect(postBody().layout).toBe('trip');
  });

  it('creates a Gallery when the cards are never touched (no extra step)', async () => {
    await mount();
    await click(q('[data-testid="new-album"]'));
    const dialog = q('[data-testid="create-album-dialog"]')!;
    await type(dialog.querySelector<HTMLInputElement>('#create-album-title')!, 'Beach');
    await click(dialog.querySelector('button[type="submit"]'));
    expect(postBody()).toEqual({ workspace_id: 'ws_1', title: 'Beach', layout: 'gallery' });
  });

  it('hides New album for a role without create_folders', async () => {
    perms = { create_folders: false, access_album: true };
    await mount();
    expect(q('[data-testid="new-album"]')).toBeNull();
  });

  it('shows albums from people who left, with Take over, to admins only', async () => {
    former = [{ id: 'alb_old', title: 'Old trip', owner_name: 'Ayse', created_by: 'u_gone', description: null, home_folder_id: null, created_at: 1, updated_at: 1 }];
    await mount();
    expect(q('[data-testid="former-members-section"]')).toBeNull();
    expect(apiMock.mock.calls.some((c) => (c[0] as string).startsWith('/api/albums/former-members'))).toBe(false);
    act(() => root!.unmount()); container?.remove(); root = null;

    useSession.setState({ workspaces: [{ id: 'ws_1', role_id: 'role_admin' } as never] });
    await mount();
    const section = q('[data-testid="former-members-section"]')!;
    expect(section.textContent).toContain('Old trip');
    await click(section.querySelector('[data-takeover="alb_old"]'));
    const post = apiMock.mock.calls.find((c) => c[0] === '/api/albums/alb_old/takeover')!;
    expect(JSON.parse((post[1] as RequestInit).body as string)).toEqual({ workspace_id: 'ws_1' });
  });

  it('hides the section when no album lost its owner', async () => {
    useSession.setState({ workspaces: [{ id: 'ws_1', role_id: 'role_owner' } as never] });
    await mount();
    expect(q('[data-testid="former-members-section"]')).toBeNull();
  });
});

describe('Albums page: a failed load', () => {
  it('shows the error with Try again, not "No albums yet", and Try again refetches', async () => {
    const base = apiMock.getMockImplementation()!;
    let fail = true;
    apiMock.mockImplementation((p: string, init?: RequestInit) =>
      fail && p.startsWith('/api/albums?') ? Promise.reject(new Error('offline')) : base(p, init));
    await mount();
    expect(q('[data-testid="error-state"]')).not.toBeNull();
    expect(document.body.textContent).not.toContain('No albums yet');
    expect(q('[data-testid="album-grid"]')).toBeNull();

    fail = false;
    const listCalls = () => apiMock.mock.calls.filter((c) => (c[0] as string).startsWith('/api/albums?')).length;
    const before = listCalls();
    await click(qa('button').find((b) => b.textContent?.includes('Try again')) ?? null);
    expect(listCalls()).toBe(before + 1);
    expect(q('[data-testid="error-state"]')).toBeNull();
    expect(cardTitles()).toEqual(['Private trip', 'Family', 'From Can']);
  });
});

describe('album list helpers', () => {
  it('filters by tab', () => {
    const list = ALBUMS as never[];
    expect(filterAlbums(list, 'all')).toHaveLength(3);
    expect(filterAlbums(list, 'mine').map((a: { id: string }) => a.id)).toEqual(['Private trip']);
    expect(filterAlbums(list, 'shared').map((a: { id: string }) => a.id)).toEqual(['From Can']);
  });
  it('formats a date range, one month once', () => {
    const jun = Date.UTC(2025, 5, 15) / 1000;
    const aug = Date.UTC(2026, 7, 15) / 1000;
    expect(dateRange(null, null)).toBe('');
    expect(dateRange(jun, jun)).not.toContain('–');
    expect(dateRange(jun, aug)).toMatch(/2025.*–.*2026/);
    // from/to are unix SECONDS (the library's taken_at, apps/api/src/lib/album/summary.ts):
    // read as milliseconds they would all land in January 1970.
    expect(dateRange(jun, aug)).toBe('Jun 2025 – Aug 2026');
    expect(dateRange(jun, jun)).toBe('Jun 2025');
  });
});
