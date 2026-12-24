import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
const viewerProps = vi.fn();
vi.mock('@/components/file-viewer', () => ({
  FileViewer: (props: Record<string, unknown>) => { viewerProps(props); return <div data-testid="viewer" />; },
}));
vi.mock('@/components/video-poster', () => ({ VideoPoster: () => null }));
// Records the monthKeys array the feed hands the year jump, to check it is memoized.
const jumpKeys: string[][] = [];
vi.mock('@/components/album/year-bar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/album/year-bar')>();
  return {
    ...actual,
    useJumpToMonth: (o: Parameters<typeof actual.useJumpToMonth>[0]) => { jumpKeys.push(o.monthKeys); return actual.useJumpToMonth(o); },
  };
});

const { default: AlbumPhotosPage } = await import('./photos');
const { groupByDay } = await import('@/components/album/timeline');
const { yearsOf } = await import('@/components/album/year-bar');
const { useWorkspace } = await import('@/stores/workspace');
const { useSession } = await import('@/stores/session');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // Base UI's Checkbox re-dispatches its click as a PointerEvent, which jsdom lacks.
  const w = window as unknown as { PointerEvent?: typeof MouseEvent; MouseEvent: typeof MouseEvent };
  if (!w.PointerEvent) w.PointerEvent = w.MouseEvent;
});

// Camera wall clocks (read in UTC), so the days do not depend on the test machine's zone.
const SAT_14_JUN_2025_10H = 1749895200;
const SAT_14_JUN_2025_08H = SAT_14_JUN_2025_10H - 2 * 3600;
const THU_12_JUN_2025_10H = 1749722400;

const photo = (id: string, taken: number) => ({
  id, name: `${id}.jpg`, size_bytes: 1000, mime_type: 'image/jpeg', folder_id: null, created_at: taken, updated_at: taken,
  current_version: 1, lock_mode: null, taken_at: taken, taken_is_wall_clock: true,
});

const PAGE = {
  ok: true,
  months: [{ key: '2025-06', label: 'June 2025', files: [photo('a', SAT_14_JUN_2025_10H), photo('b', SAT_14_JUN_2025_08H), photo('c', THU_12_JUN_2025_10H)] }],
  next_cursor: null,
  counts: { '2025-06': 3, '2024-03': 5 },
  total: 8,
};

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const libraryPaths = () => apiMock.mock.calls.map((c) => c[0] as string).filter((p) => p.startsWith('/api/library'));
const callsTo = (path: string, method: string) =>
  apiMock.mock.calls.filter((c) => c[0] === path && (c[1] as RequestInit | undefined)?.method === method);

beforeEach(() => {
  useWorkspace.setState({ activeId: 'ws_1' });
  viewerProps.mockReset();
  apiMock.mockReset();
  apiMock.mockImplementation((p: string, init?: RequestInit) => {
    if (p.startsWith('/api/library')) return Promise.resolve(PAGE);
    if (p.startsWith('/api/favourites')) return Promise.resolve({ ok: true, files: [], folders: [] });
    if (p.startsWith('/api/albums') && (!init || !init.method)) {
      return Promise.resolve({ ok: true, albums: [
        { id: 'alb_1', title: 'Summer', access: 'owner', count: 4, cover: null },
        { id: 'alb_2', title: 'Read only', access: 'viewer', count: 2, cover: null },
      ] });
    }
    if (p === '/api/albums' && init?.method === 'POST') return Promise.resolve({ ok: true, album: { id: 'alb_new', title: 'Trip' } });
    if (p === '/api/photos/archive') return Promise.resolve({ ok: true, changed: 2 });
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

async function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/album/photos']}>
          <AlbumPhotosPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

const q = <T extends Element = HTMLElement>(sel: string) => document.body.querySelector<T & HTMLElement>(sel);
const click = async (el: Element | null) => {
  expect(el).not.toBeNull();
  await act(async () => { (el as HTMLElement).click(); });
  await flush();
};
const byLabel = (label: string) => q(`[aria-label="${label}"]`);
const params = (path: string) => new URLSearchParams(path.split('?')[1]);

describe('Album Photos timeline', () => {
  it('asks for photos and videos mixed without archived ones and no filter, then each chip changes the request', async () => {
    await mount();
    const first = params(libraryPaths()[0]);
    expect(first.get('kind')).toBe('media');
    expect(first.get('archived')).toBe('exclude');
    expect(first.has('filter')).toBe(false);

    await click(q('[data-chip="favourites"]'));
    const fav = params(libraryPaths().at(-1)!);
    expect(fav.get('archived')).toBe('exclude');
    expect(fav.get('filter')).toBe('favourites');
    // Favourite videos are favourites too: the chip asks for photos and videos mixed.
    expect(fav.get('kind')).toBe('media');
    expect(q('[data-chip="favourites"]')!.getAttribute('aria-pressed')).toBe('true');

    await click(q('[data-chip="videos"]'));
    const vid = params(libraryPaths().at(-1)!);
    expect(vid.get('kind')).toBe('videos');
    expect(vid.has('filter')).toBe(false);

    await click(q('[data-chip="screenshots"]'));
    expect(params(libraryPaths().at(-1)!).get('filter')).toBe('screenshots');
    expect(params(libraryPaths().at(-1)!).get('kind')).toBe('photos');
    await click(q('[data-chip="live"]'));
    expect(params(libraryPaths().at(-1)!).get('filter')).toBe('live');
    expect(params(libraryPaths().at(-1)!).get('kind')).toBe('photos');
  });

  it('draws one header per day inside the month, and the year rail from counts', async () => {
    await mount();
    const month = q('[data-month="2025-06"]')!;
    expect(month.querySelector('h2')!.textContent).toBe('June 2025');
    const days = [...month.querySelectorAll('[data-day]')];
    expect(days.map((d) => d.getAttribute('data-day'))).toEqual(['2025-06-14', '2025-06-12']);
    expect(days[0].querySelector('h3')!.textContent).toMatch(/Sat.*14.*2025|Sat.*Jun.*14/);
    expect(days[0].querySelectorAll('[data-testid^="photo-"]')).toHaveLength(2);
    expect(days[1].querySelectorAll('[data-testid^="photo-"]')).toHaveLength(1);

    const rail = q('[data-testid="year-bar"]')!;
    expect([...rail.querySelectorAll('[data-tick]')].map((b) => b.getAttribute('data-tick'))).toEqual(['2025-06', '2024-03']);
    expect([...rail.querySelectorAll('[data-year]')].map((b) => b.textContent)).toEqual(['2025', '2024']);
    // People and Places live in the tabs above, not as tiles on the page.
    expect(q('a[href="/personas"]')).toBeNull();
  });

  it('archives two selected photos with both ids and takes them off the timeline', async () => {
    await mount();
    await click(byLabel('Select a.jpg'));
    await click(byLabel('Select c.jpg'));
    expect(q('[data-testid="album-selection-bar"]')!.textContent).toContain('2 selected');

    await click(q('[data-action="archive"]'));
    const calls = callsTo('/api/photos/archive', 'POST');
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0][1].body as string)).toEqual({ workspace_id: 'ws_1', file_ids: ['a', 'c'] });
    expect(q('[data-testid="photo-a"]')).toBeNull();
    expect(q('[data-testid="photo-c"]')).toBeNull();
    expect(q('[data-testid="photo-b"]')).not.toBeNull();
    expect(q('[data-testid="album-selection-bar"]')).toBeNull();
  });

  it('adds the selection to a new album from the dialog, and lists only albums the member may add to', async () => {
    await mount();
    await click(byLabel('Select a.jpg'));
    await click(byLabel('Select b.jpg'));
    await click(byLabel('Add to album'));
    const dialog = q('[data-testid="add-to-album-dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain('Summer');
    expect(dialog.textContent).not.toContain('Read only');

    const input = dialog.querySelector<HTMLInputElement>('#album-new-title')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'Trip');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(dialog.querySelector('button[type="submit"]'));
    const calls = callsTo('/api/albums', 'POST');
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0][1].body as string)).toEqual({ workspace_id: 'ws_1', title: 'Trip', file_ids: ['a', 'b'] });
  });

  it('hides the New album field from a role that may not create folders', async () => {
    const base = apiMock.getMockImplementation()!;
    apiMock.mockImplementation((p: string, init?: RequestInit) => p.startsWith('/api/me/permissions')
      ? Promise.resolve({ ok: true, user_id: 'u', role_id: 'r', permissions: { access_album: true, create_folders: false } })
      : base(p, init));
    await mount();
    await click(byLabel('Select a.jpg'));
    await click(byLabel('Add to album'));
    const dialog = q('[data-testid="add-to-album-dialog"]')!;
    expect(dialog.textContent).toContain('Summer');
    expect(dialog.querySelector('#album-new-title')).toBeNull();
    expect(dialog.querySelector('button[type="submit"]')).toBeNull();
  });

  it('the New album title field allows at most 120 characters', async () => {
    await mount();
    await click(byLabel('Select a.jpg'));
    await click(byLabel('Add to album'));
    expect(q('#album-new-title')!.getAttribute('maxlength')).toBe('120');
  });

  it('adds the selection to an existing album', async () => {
    await mount();
    await click(byLabel('Select c.jpg'));
    await click(byLabel('Add to album'));
    const row = [...q('[data-testid="add-to-album-dialog"]')!.querySelectorAll('li button')].find((b) => b.textContent?.includes('Summer'))!;
    await click(row);
    const calls = callsTo('/api/albums/alb_1/items', 'POST');
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0][1].body as string)).toEqual({ workspace_id: 'ws_1', file_ids: ['c'] });
  });

  it('favourites the selection through the favourites API', async () => {
    await mount();
    await click(byLabel('Select a.jpg'));
    await click(byLabel('Select b.jpg'));
    await click(q('[data-testid="album-selection-bar"] [aria-label="Add to favourites"]'));
    const bodies = callsTo('/api/favourites', 'POST').map((c) => JSON.parse(c[1].body as string));
    expect(bodies).toEqual([{ file_id: 'a', workspace_id: 'ws_1' }, { file_id: 'b', workspace_id: 'ws_1' }]);
  });

  it('draws a video in the All feed as a video card beside the photo tiles', async () => {
    const video = { ...photo('v', SAT_14_JUN_2025_08H), name: 'v.mp4', mime_type: 'video/mp4', taken_is_wall_clock: false };
    apiMock.mockImplementation((p: string) => {
      if (p.startsWith('/api/library')) return Promise.resolve({ ...PAGE, months: [{ ...PAGE.months[0], files: [...PAGE.months[0].files, video] }] });
      return Promise.resolve({ ok: true, files: [], folders: [], albums: [] });
    });
    await mount();
    expect(q('[data-testid="video-v"]')).not.toBeNull();
    expect(q('[data-testid="photo-v"]')).toBeNull();
    expect(q('[data-testid="photo-a"]')).not.toBeNull();
  });

  it('keeps the month keys for the year jump stable across re-renders', async () => {
    await mount();
    const before = jumpKeys.at(-1)!;
    const renders = jumpKeys.length;
    await click(byLabel('Select a.jpg'));
    expect(jumpKeys.length).toBeGreaterThan(renders);
    expect(before).toEqual(['2025-06']);
    expect(jumpKeys.slice(renders).every((k) => k === before)).toBe(true);
  });

  it('opens a photo in the file viewer', async () => {
    await mount();
    await click(q('[data-testid="photo-b"]'));
    expect(q('[data-testid="viewer"]')).not.toBeNull();
    const props = viewerProps.mock.calls.at(-1)![0] as { file: { id: string }; files: { id: string }[] };
    expect(props.file.id).toBe('b');
    expect(props.files.map((f) => f.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('groupByDay / yearsOf', () => {
  it('splits consecutive items by their day and keeps feed order', () => {
    const days = groupByDay([photo('a', SAT_14_JUN_2025_10H), photo('b', SAT_14_JUN_2025_08H), photo('c', THU_12_JUN_2025_10H)] as never, 'photos');
    expect(days.map((d) => [d.key, d.files.map((f) => f.id)])).toEqual([['2025-06-14', ['a', 'b']], ['2025-06-12', ['c']]]);
  });

  it('sums months into years, newest first', () => {
    expect(yearsOf({ '2024-03': 5, '2025-06': 3, '2024-01': 2 })).toEqual([{ year: '2025', count: 3 }, { year: '2024', count: 7 }]);
  });
});

describe('Album Photos right-click menu', () => {
  const rightClick = async (el: Element | null) => {
    expect(el).not.toBeNull();
    await act(async () => { el!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 40 })); });
    await flush();
  };
  const menuLabels = () => [...document.body.querySelectorAll('[role=menu] [role=menuitem]')].map((b) => b.textContent);

  /** What the Files page's menu (fileMenuItems) lists for this file, with every permission on and no lock/hide (the feed's can_lock/can_hide are off). */
  async function filesLabels(file: ReturnType<typeof photo>) {
    const { fileMenuItems } = await import('@/components/file-actions');
    const { useT } = await import('@/lib/i18n');
    let labels: string[] = [];
    const noop = () => {};
    function Probe() {
      const t = useT();
      labels = fileMenuItems(file as never, {
        t, can: () => true, canLock: false, canHide: false, canDelete: true, isFavourite: false,
        onView: noop, onOpenTextEditor: noop, onDownload: noop, onShare: noop, onComments: noop, onToggleFavourite: noop,
        onInfo: noop, onRename: noop, onCopy: noop, onMove: noop, onAddToGroup: noop, onUploadVersion: noop,
        onVersionHistory: noop, onLock: noop, onHide: noop, onDelete: noop,
      }).filter((i) => !i.hidden && !i.separator).map((i) => i.label);
      return null;
    }
    const div = document.createElement('div');
    const r = createRoot(div);
    await act(async () => { r.render(<Probe />); });
    act(() => r.unmount());
    return labels;
  }

  it('opens the Files menu for the photo, plus Add to album and Archive above Delete', async () => {
    await mount();
    await rightClick(q('[data-testid="photo-a"]'));
    const files = await filesLabels(photo('a', SAT_14_JUN_2025_10H));
    const labels = menuLabels();
    expect(q('[role=menu]')!.getAttribute('aria-label')).toContain('a.jpg');
    expect(labels).toEqual([...files.slice(0, -1), 'Add to album', 'Archive', files.at(-1)]);
    expect(files.at(-1)).toBe('Delete');
    expect(files).toContain('Rename');
  });

  it('Delete from the menu trashes the file through the Files call and the tile goes', async () => {
    await mount();
    await rightClick(q('[data-testid="photo-a"]'));
    const del = [...document.body.querySelectorAll<HTMLElement>('[role=menuitem]')].find((b) => b.textContent === 'Delete');
    await click(del!);
    const dialog = q('[role=dialog]')!;
    expect(dialog.textContent).toContain('a.jpg');
    const confirm = [...dialog.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent?.trim() === 'Delete');
    await click(confirm!);
    expect(callsTo('/api/files/a?trash_only=1', 'DELETE')).toHaveLength(1);
    expect(q('[data-testid="photo-a"]')).toBeNull();
    expect(q('[data-testid="photo-b"]')).not.toBeNull();
  });

  it('Archive from the menu acts on the whole selection when the tile is in it', async () => {
    await mount();
    await click(byLabel('Select a.jpg'));
    await click(byLabel('Select b.jpg'));
    await rightClick(q('[data-testid="photo-a"]'));
    const archive = [...document.body.querySelectorAll<HTMLElement>('[role=menuitem]')].find((b) => b.textContent === 'Archive');
    await click(archive!);
    const call = callsTo('/api/photos/archive', 'POST')[0];
    expect(JSON.parse((call[1] as RequestInit).body as string).file_ids.sort()).toEqual(['a', 'b']);
  });
});

describe('Album Photos search field', () => {
  const setFlags = (album_search_enabled: 0 | 1) => {
    useSession.setState({ workspaces: [{ id: 'ws_1', album_enabled: 1, album_search_enabled, e2ee_mode: 0 }] } as never);
    const base = apiMock.getMockImplementation()!;
    apiMock.mockImplementation((p: string, init?: RequestInit) => (p.startsWith('/api/me/permissions')
      ? Promise.resolve({ ok: true, permissions: { access_album: true, access_files: true } })
      : base(p, init)));
  };
  afterEach(() => useSession.setState({ workspaces: null }));

  it('is hidden while album_search_enabled is 0', async () => {
    setFlags(0);
    await mount();
    expect(q('input[type="search"]')).toBeNull();
    expect(q('[data-testid="album-timeline"]')).not.toBeNull();
  });

  it('sits above the chips and the timeline when album_search_enabled is 1', async () => {
    setFlags(1);
    await mount();
    expect(q('input[type="search"]')?.getAttribute('aria-label')).toBe('Search photos');
    expect(q('[data-testid="album-timeline"]')).not.toBeNull();
  });
});

describe('Album Photos Memories', () => {
  const CARD = { key: 'otd:2023-12-09', kind: 'on_this_day', title_parts: { years_ago: 3, window: 'day' }, from: 1, to: 2, count: 3, cover_file_id: 'c1', years_ago: 3 };
  const setFlags = (album_memories_enabled: 0 | 1, cards: unknown[] = [CARD]) => {
    useSession.setState({ workspaces: [{ id: 'ws_1', album_enabled: 1, album_memories_enabled, e2ee_mode: 0 }] } as never);
    const base = apiMock.getMockImplementation()!;
    apiMock.mockImplementation((p: string, init?: RequestInit) => {
      if (p.startsWith('/api/me/permissions')) return Promise.resolve({ ok: true, permissions: { access_album: true, access_files: true } });
      if (p.startsWith('/api/albums/memories?')) return Promise.resolve({ ok: true, memories_off: false, cards });
      return base(p, init);
    });
  };
  const memoryCalls = () => apiMock.mock.calls.map((c) => c[0] as string).filter((p) => p.startsWith('/api/albums/memories'));
  afterEach(() => useSession.setState({ workspaces: null }));

  it('shows neither the strip nor the settings link while album_memories_enabled is 0, and asks for no memories', async () => {
    setFlags(0);
    await mount();
    expect(q('[data-testid="memories-strip"]')).toBeNull();
    expect(q('[data-testid="memories-settings-link"]')).toBeNull();
    expect(memoryCalls()).toEqual([]);
  });

  it('shows the strip above the chips when there is a card, plus the settings link', async () => {
    setFlags(1);
    await mount();
    const strip = q('[data-testid="memories-strip"]');
    expect(strip).not.toBeNull();
    const chips = q('[data-chip="all"]')!;
    expect(strip!.compareDocumentPosition(chips) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const link = q('[data-testid="memories-settings-link"]')!;
    expect(link.getAttribute('href')).toBe('/album/photos/memories');
    expect(link.getAttribute('aria-label')).toBe('Memories settings');
    const p = params(memoryCalls()[0]);
    expect(p.has('tz_offset')).toBe(true);
    expect(p.get('date')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('hides the strip with no cards but keeps the settings link', async () => {
    setFlags(1, []);
    await mount();
    expect(q('[data-testid="memories-strip"]')).toBeNull();
    expect(q('[data-testid="memories-settings-link"]')).not.toBeNull();
  });
});
