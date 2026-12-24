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
const viewerProps = vi.fn();
vi.mock('@/components/file-viewer', () => ({
  FileViewer: (props: Record<string, unknown>) => { viewerProps(props); return <div data-testid="viewer" />; },
}));
// jsdom has no WebGL: the Trip map is a stand-in that shows the stops it was given.
vi.mock('@/components/album/trip-route-map', () => ({
  TripRouteMap: (props: { stops: { name: string }[] }) => <div data-testid="route-map">{props.stops.map((s) => s.name).join(' > ')}</div>,
}));
vi.mock('@/components/video-poster', () => ({ VideoPoster: () => null }));
vi.mock('@/components/file-preview-image', () => ({ FilePreviewImage: () => <span /> }));
const uploadMock = vi.fn();
vi.mock('@/lib/upload-drop', () => ({ uploadFromPicker: (...a: unknown[]) => uploadMock(...a) }));
vi.mock('@/components/folder-picker-dialog', () => ({
  FolderPickerDialog: (p: { open: boolean; onSelect: (id: string | null, name: string) => void }) =>
    p.open ? <button type="button" data-testid="pick-folder" onClick={() => p.onSelect('fo_dest', 'Dest')}>pick</button> : null,
}));

const { default: AlbumDetailPage } = await import('./album-detail');
const { ApiError } = await import('@/api/client');
const { useWorkspace } = await import('@/stores/workspace');
const { toast } = await import('@/lib/toast');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const w = window as unknown as { PointerEvent?: typeof MouseEvent; MouseEvent: typeof MouseEvent };
  if (!w.PointerEvent) w.PointerEvent = w.MouseEvent;
});

const T = 1749895200;
const photo = (id: string, folder: string | null) => ({
  id, name: `${id}.jpg`, size_bytes: 1000, mime_type: 'image/jpeg', folder_id: folder, created_at: T, updated_at: T,
  current_version: 1, lock_mode: null, taken_at: T, taken_is_wall_clock: true,
});
const PAGE = {
  ok: true,
  months: [{ key: '2025-06', label: 'June 2025', files: [photo('home1', 'fo_home'), photo('ptr1', 'fo_other')] }],
  next_cursor: null, counts: { '2025-06': 2 }, total: 2,
};

// The Trip layout's places: ptr1 at a place on the route, home1 with no location.
const PLACES = {
  ok: true,
  sections: [{ key: 'kas', name: 'Kaş', country_code: 'TR', country: 'Turkey', latitude: 36.2, longitude: 29.6, from_day: '2025-06-14', to_day: '2025-06-14', count: 1, items: [photo('ptr1', 'fo_other')] }],
  no_location: [photo('home1', 'fo_home')],
  truncated: false,
};

type Detail = {
  access: string;
  members: unknown[];
  home_folder: { id: string | null; state: string; can_upload: boolean; reason: string | null };
};
let detail: Detail;
let layout: string | undefined;
const detailBody = () => ({
  ok: true,
  album: {
    id: 'alb_1', created_by: 'u_me', title: 'Summer', description: null, cover_file_id: null, home_folder_id: 'fo_home', kind: 'album', sort_mode: 'taken_desc', created_at: 1, updated_at: 1,
    ...(layout === undefined ? {} : { layout }),
  },
  ...detail,
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let location = '';
let locationSearch = '';
function LocationProbe() { const l = useLocation(); location = l.pathname; locationSearch = l.search; return null; }

const calls = (path: string | RegExp, method?: string) => apiMock.mock.calls.filter((c) => {
  const p = c[0] as string;
  const m = (c[1] as RequestInit | undefined)?.method;
  return (typeof path === 'string' ? p === path : path.test(p)) && (method === undefined || m === method);
});
const bodyOf = (c: unknown[]) => JSON.parse((c[1] as RequestInit).body as string);
const destructive = () => [
  ...calls('/api/files/batch-delete'),
  ...calls(/^\/api\/files\/[^/]+\/move$/),
];

beforeEach(() => {
  detail = { access: 'owner', members: [], home_folder: { id: 'fo_home', state: 'ok', can_upload: true, reason: null } };
  layout = undefined;
  viewerProps.mockReset();
  location = '';
  uploadMock.mockReset();
  uploadMock.mockResolvedValue({ queued: 1, folders: 0, skipped: 0, hadDirectory: false });
  useWorkspace.setState({ activeId: 'ws_1' });
  apiMock.mockReset();
  apiMock.mockImplementation((p: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (p.startsWith('/api/me/permissions')) return Promise.resolve({ ok: true, user_id: 'u_me', role_id: 'role_member', permissions: { access_album: true } });
    if (p.startsWith('/api/favourites')) return Promise.resolve({ ok: true, files: [], folders: [] });
    if (p.startsWith('/api/team')) return Promise.resolve({ ok: true, members: [
      { user_id: 'u_me', name: 'Me Myself', email: 'me@example.com', avatar_url: null },
      { user_id: 'u_can', name: 'Can Demir', email: 'can@example.com', avatar_url: null },
    ] });
    if (p.startsWith('/api/albums/alb_1/items') && method === 'GET') return Promise.resolve(PAGE);
    if (p.startsWith('/api/albums/alb_1/places?')) return Promise.resolve(PLACES);
    if (p === '/api/albums/alb_1/items' && method === 'DELETE') {
      const ids = (JSON.parse(init!.body as string) as { file_ids: string[] }).file_ids;
      if (ids.includes('home1')) return Promise.reject(new ApiError(409, JSON.stringify({ ok: false, error: 'in_home_folder', file_ids: ['home1'] })));
      return Promise.resolve({ ok: true, removed: ids.length });
    }
    if (p === '/api/albums/alb_1/home-folder') return Promise.resolve({ ok: true, home_folder_id: 'fo_new', created: true });
    if (p.startsWith('/api/albums/alb_1?') && method === 'GET') return Promise.resolve(detailBody());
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

async function mount(path = '/album/alb_1') {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
  await act(async () => {
    root!.render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/album/:id" element={<><AlbumDetailPage /><LocationProbe /></>} />
            <Route path="*" element={<LocationProbe />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

const q = (sel: string) => document.body.querySelector<HTMLElement>(sel);
const click = async (el: Element | null) => {
  expect(el).not.toBeNull();
  await act(async () => { (el as HTMLElement).click(); });
  await flush();
};
/** Selects a tile the way a member does: the tile's checkbox. */
const selectTile = async (id: string) => {
  const tile = q(`[data-testid="photo-${id}"]`)!;
  await act(async () => { tile.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })); });
  await flush();
};

describe('Album detail', () => {
  it('shows the title, count and the owner-only controls', async () => {
    await mount();
    expect(q('h1')!.textContent).toBe('Summer');
    expect(document.body.textContent).toContain('2 photos');
    expect(q('[data-action="share"]')).not.toBeNull();
    expect(q('[data-action="add-photos"]')).not.toBeNull();
    expect(q('[data-action="delete-album"]')).not.toBeNull();
    expect(q('[data-tag="private"]')!.textContent).toContain('Only you see this album');
    expect(q('[data-testid="album-trashed-banner"]')).toBeNull();
  });

  it('disables Upload with the reason when the folder is out of scope', async () => {
    detail = { access: 'contributor', members: [], home_folder: { id: 'fo_home', state: 'ok', can_upload: false, reason: 'out_of_scope' } };
    await mount();
    const upload = q('[data-action="upload"]') as HTMLButtonElement;
    expect(upload.disabled).toBe(true);
    const reason = q('[data-reason="out_of_scope"]')!;
    expect(reason.textContent).toBe("This album's folder is outside the part of Files you can open.");
    expect(upload.getAttribute('aria-describedby')).toBe(reason.id);
    // A contributor adds photos but neither shares nor deletes.
    expect(q('[data-action="add-photos"]')).not.toBeNull();
    expect(q('[data-action="share"]')).toBeNull();
    expect(q('[data-action="delete-album"]')).toBeNull();
  });

  it('shows the trashed banner, and Upload asks for the home folder first then uploads into it', async () => {
    detail = { access: 'owner', members: [], home_folder: { id: 'fo_home', state: 'trashed', can_upload: true, reason: null } };
    await mount();
    expect(q('[data-testid="album-trashed-banner"]')!.textContent).toBe("This album's folder is in Trash. Restore it, or new uploads go to a new folder.");

    const input = q('[data-testid="album-upload-input"]') as HTMLInputElement;
    const file = new File(['x'], 'a.jpg', { type: 'image/jpeg' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await flush();

    const ensure = calls('/api/albums/alb_1/home-folder', 'POST');
    expect(ensure).toHaveLength(1);
    expect(bodyOf(ensure[0])).toEqual({ workspace_id: 'ws_1' });
    expect(uploadMock).toHaveBeenCalledTimes(1);
    expect(uploadMock.mock.calls[0][0]).toEqual([file]);
    expect(uploadMock.mock.calls[0][1]).toEqual({ workspace_id: 'ws_1', folder_id: 'fo_new' });
  });

  it('removes a pointed-at photo straight away', async () => {
    await mount();
    await selectTile('ptr1');
    await click(q('[data-action="remove-from-album"]'));
    const del = calls('/api/albums/alb_1/items', 'DELETE');
    expect(del).toHaveLength(1);
    expect(bodyOf(del[0])).toEqual({ workspace_id: 'ws_1', file_ids: ['ptr1'] });
    expect(q('[data-testid="remove-from-album-dialog"]')).toBeNull();
  });

  it('opens move-or-delete for a home-folder photo and touches nothing until a choice is made', async () => {
    await mount();
    await selectTile('home1');
    await selectTile('ptr1');
    await click(q('[data-action="remove-from-album"]'));

    const dialog = q('[data-testid="remove-from-album-dialog"]')!;
    expect(dialog.textContent).toContain("1 photo is stored in this album's folder");
    expect(destructive()).toHaveLength(0);
    // The pointer outside the folder still leaves the album.
    const dels = calls('/api/albums/alb_1/items', 'DELETE');
    expect(dels.map(bodyOf).map((b) => b.file_ids)).toEqual([['home1', 'ptr1'], ['ptr1']]);
    // The removed pointer leaves the selection; the home-folder photo stays selected.
    expect(q('[data-testid="album-detail-selection-bar"]')!.textContent).toContain('1 selected');

    // Delete asks "Are you sure?" first.
    await click(dialog.querySelector('[data-action="delete"]'));
    expect(q('[data-testid="remove-from-album-dialog"]')!.textContent).toContain('Are you sure?');
    expect(q('[data-testid="remove-from-album-dialog"]')!.textContent).toContain('You are moving 1 photo to Trash.');
    expect(destructive()).toHaveLength(0);
    await click(q('[data-action="confirm-delete"]'));
    const trash = calls('/api/files/batch-delete', 'POST');
    expect(trash).toHaveLength(1);
    expect(bodyOf(trash[0])).toEqual({ workspace_id: 'ws_1', file_ids: ['home1'] });
    expect(calls(/\/move$/)).toHaveLength(0);
    expect(q('[data-testid="remove-from-album-dialog"]')).toBeNull();
  });

  it('moves a home-folder photo out through the folder picker and the move API', async () => {
    await mount();
    await selectTile('home1');
    await click(q('[data-action="remove-from-album"]'));
    await click(q('[data-action="move-out"]'));
    expect(destructive()).toHaveLength(0);
    await click(q('[data-testid="pick-folder"]'));
    const move = calls('/api/files/home1/move', 'PUT');
    expect(move).toHaveLength(1);
    expect(bodyOf(move[0])).toEqual({ folder_id: 'fo_dest' });
    expect(calls('/api/files/batch-delete')).toHaveLength(0);
  });

  it('takes a Live Photo twin along on Move out and on Delete', async () => {
    const still = PAGE.months[0].files[0] as Record<string, unknown>;
    still.live_video_id = 'twin1';
    try {
      await mount();
      await selectTile('home1');
      await click(q('[data-action="remove-from-album"]'));
      await click(q('[data-action="move-out"]'));
      await click(q('[data-testid="pick-folder"]'));
      expect(calls('/api/files/home1/move', 'PUT')).toHaveLength(1);
      const twinMove = calls('/api/files/twin1/move', 'PUT');
      expect(twinMove).toHaveLength(1);
      expect(bodyOf(twinMove[0])).toEqual({ folder_id: 'fo_dest' });
      // The moved pair's pointers leave the album too.
      expect(calls('/api/albums/alb_1/items', 'DELETE').map(bodyOf).map((b) => b.file_ids)).toContainEqual(['home1', 'twin1']);

      apiMock.mockClear();
      await selectTile('home1');
      await click(q('[data-action="remove-from-album"]'));
      await click(q('[data-action="delete"]'));
      await click(q('[data-action="confirm-delete"]'));
      const trash = calls('/api/files/batch-delete', 'POST');
      expect(trash.map(bodyOf)).toEqual([{ workspace_id: 'ws_1', file_ids: ['home1', 'twin1'] }]);
    } finally {
      delete still.live_video_id;
    }
  });

  it('the upload picker accepts HEIC and HEIF by extension', async () => {
    await mount();
    expect(q('[data-testid="album-upload-input"]')!.getAttribute('accept')).toBe('image/*,video/*,.heic,.heif');
  });

  it('shares with everyone in the workspace from the members dialog', async () => {
    await mount();
    await click(q('[data-action="share"]'));
    const dialog = q('[data-testid="album-members-dialog"]')!;
    // The owner is not offered as a member.
    expect(dialog.querySelector('[data-user="u_me"]')).toBeNull();
    await click(dialog.querySelector('[data-testid="album-everyone-switch"]'));
    expect(dialog.querySelector('[data-testid="album-everyone-switch"]')!.getAttribute('aria-checked')).toBe('true');
    await click(dialog.querySelector('[data-user="u_can"]'));
    await click(dialog.querySelector('[data-testid="album-members-save"]'));
    const put = calls('/api/albums/alb_1/members', 'PUT');
    expect(put).toHaveLength(1);
    expect(bodyOf(put[0])).toEqual({
      workspace_id: 'ws_1',
      members: [
        { principal_type: 'workspace', principal_id: 'ws_1', role: 'viewer' },
        { principal_type: 'user', principal_id: 'u_can', role: 'viewer' },
      ],
      base: [],
    });
  });

  it('a refresh that fails keeps the album on screen, with the open members dialog and its ticks', async () => {
    const answer = apiMock.getMockImplementation()!;
    let refusal: unknown = null;
    apiMock.mockImplementation((p: string, init?: RequestInit) => refusal && p.startsWith('/api/albums/alb_1?')
      ? Promise.reject(refusal) : answer(p, init));
    // Coming back to the window reads the album again.
    const comeBack = async () => {
      const before = calls(/^\/api\/albums\/alb_1\?/).length;
      await act(async () => { window.dispatchEvent(new Event('visibilitychange')); });
      await flush();
      expect(calls(/^\/api\/albums\/alb_1\?/).length).toBeGreaterThan(before);
    };
    await mount();
    await click(q('[data-action="share"]'));
    await click(q('[data-user="u_can"]'));

    refusal = new ApiError(500, JSON.stringify({ error: 'Something broke on our side.' }));
    await comeBack();
    expect(q('[data-testid="error-state"]')).toBeNull();
    expect(q('h1')!.textContent).toBe('Summer');
    expect((q('[data-user="u_can"]') as HTMLInputElement).checked).toBe(true);

    // An album that is gone, or no longer shared with the caller, still leaves the screen.
    refusal = new ApiError(404, JSON.stringify({ error: 'not_found' }));
    await comeBack();
    expect(q('h1')).toBeNull();
    expect(document.body.textContent).toContain("This album isn't available");
  });

  it('leaves the row of somebody it has no name for to the server, which knows who has left the workspace', async () => {
    detail = { ...detail, members: [
      { principal_type: 'user', principal_id: 'u_can', role: 'editor' },
      { principal_type: 'user', principal_id: 'u_gone', role: 'viewer' },
    ] };
    await mount();
    await click(q('[data-action="share"]'));
    expect(q('[data-user="u_gone"]')).toBeNull();
    await click(q('[data-testid="album-members-save"]'));
    const put = calls('/api/albums/alb_1/members', 'PUT');
    expect(put).toHaveLength(1);
    expect(bodyOf(put[0])).toMatchObject({ members: detail.members, base: detail.members });
  });

  it('stops ticking more members at 100 entries', async () => {
    const people = Array.from({ length: 101 }, (_, i) => ({ user_id: `u_${i}`, name: `Person ${i}`, email: `p${i}@example.com`, avatar_url: null }));
    const base = apiMock.getMockImplementation()!;
    apiMock.mockImplementation((p: string, init?: RequestInit) => p.startsWith('/api/team')
      ? Promise.resolve({ ok: true, members: people }) : base(p, init));
    detail = { ...detail, members: people.slice(0, 99).map((m) => ({ principal_type: 'user', principal_id: m.user_id, role: 'viewer' })) };
    await mount();
    await click(q('[data-action="share"]'));
    const dialog = q('[data-testid="album-members-dialog"]')!;
    const box = (id: string) => dialog.querySelector<HTMLInputElement>(`[data-user="${id}"]`)!;
    expect(box('u_99').disabled).toBe(false);
    await click(box('u_99'));
    expect(box('u_100').disabled).toBe(true);
    // A ticked one can still be unticked.
    expect(box('u_99').disabled).toBe(false);
    await click(dialog.querySelector('[data-testid="album-members-save"]'));
    expect(bodyOf(calls('/api/albums/alb_1/members', 'PUT')[0]).members).toHaveLength(100);
  });

  it('the members dialog: a 403 roster says the role cannot see the list; another failure shows Try again, which refetches', async () => {
    const base = apiMock.getMockImplementation()!;
    let teamError: unknown = new ApiError(403, JSON.stringify({ error: "You don't have permission to view team members" }));
    apiMock.mockImplementation((p: string, init?: RequestInit) => p.startsWith('/api/team')
      ? (teamError ? Promise.reject(teamError) : base(p, init)) : base(p, init));
    await mount();
    await click(q('[data-action="share"]'));
    let dialog = q('[data-testid="album-members-dialog"]')!;
    expect(dialog.textContent).toContain("Your role can't see the member list.");
    expect(dialog.querySelector('[data-testid="error-state"]')).toBeNull();
    act(() => root!.unmount()); container!.remove(); root = null;

    teamError = new ApiError(500, JSON.stringify({ error: 'Something broke on our side.' }));
    await mount();
    await click(q('[data-action="share"]'));
    dialog = q('[data-testid="album-members-dialog"]')!;
    expect(dialog.querySelector('[data-testid="error-state"]')).not.toBeNull();
    expect(dialog.textContent).not.toContain("Your role can't see the member list.");
    const before = calls(/^\/api\/team/).length;
    teamError = null;
    await click([...dialog.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again')) ?? null);
    expect(calls(/^\/api\/team/).length).toBe(before + 1);
    expect(dialog.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(dialog.querySelector('[data-user="u_can"]')).not.toBeNull();
  });

  it('shows member avatars for a shared album', async () => {
    detail = { ...detail, members: [{ principal_type: 'user', principal_id: 'u_can', role: 'editor' }] };
    await mount();
    expect(q('[data-testid="album-members"]')!.textContent).toContain('CD');
    expect(q('[data-tag="private"]')).toBeNull();
  });

  it('renames in place', async () => {
    await mount();
    await click(q('button[aria-label="Rename"]'));
    const input = q('[data-testid="album-title-input"]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Summer 2025');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    await flush();
    const patch = calls('/api/albums/alb_1', 'PATCH');
    expect(patch).toHaveLength(1);
    expect(bodyOf(patch[0])).toEqual({ workspace_id: 'ws_1', title: 'Summer 2025' });
  });

  const typeTitle = async (input: HTMLInputElement, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  it('Escape cancels a rename and never saves, even when the field blurs after', async () => {
    await mount();
    await click(q('button[aria-label="Rename"]'));
    const input = q('[data-testid="album-title-input"]') as HTMLInputElement;
    await typeTitle(input, 'Dropped');
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await act(async () => { input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
    await flush();
    expect(q('[data-testid="album-title-input"]')).toBeNull();
    expect(calls('/api/albums/alb_1', 'PATCH')).toHaveLength(0);
    expect(q('h1')!.textContent).toBe('Summer');
  });

  it('Enter saves exactly once, even when the field blurs after', async () => {
    await mount();
    await click(q('button[aria-label="Rename"]'));
    const input = q('[data-testid="album-title-input"]') as HTMLInputElement;
    await typeTitle(input, 'Summer 2025');
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
    await flush();
    expect(calls('/api/albums/alb_1', 'PATCH')).toHaveLength(1);
  });

  it('says so when removing the other pointers fails, and keeps the selection', async () => {
    const err = vi.spyOn(toast, 'error').mockImplementation(() => undefined as never);
    const base = apiMock.getMockImplementation()!;
    apiMock.mockImplementation((p: string, init?: RequestInit) => {
      if (p === '/api/albums/alb_1/items' && init?.method === 'DELETE') {
        const ids = (JSON.parse(init.body as string) as { file_ids: string[] }).file_ids;
        if (!ids.includes('home1')) return Promise.reject(new ApiError(500, JSON.stringify({ error: 'boom' })));
      }
      return base(p, init);
    });
    await mount();
    await selectTile('home1');
    await selectTile('ptr1');
    await click(q('[data-action="remove-from-album"]'));
    expect(err).toHaveBeenCalled();
    expect(q('[data-testid="remove-from-album-dialog"]')).toBeNull();
    expect(q('[data-testid="album-detail-selection-bar"]')!.textContent).toContain('2 selected');
    err.mockRestore();
  });

  it('draws a video in the album as a video tile', async () => {
    const base = apiMock.getMockImplementation()!;
    apiMock.mockImplementation((p: string, init?: RequestInit) => {
      if (p.startsWith('/api/albums/alb_1/items') && (init?.method ?? 'GET') === 'GET') {
        return Promise.resolve({ ...PAGE, months: [{ ...PAGE.months[0], files: [...PAGE.months[0].files, { ...photo('vid1', 'fo_home'), name: 'vid1.mp4', mime_type: 'video/mp4' }] }] });
      }
      return base(p, init);
    });
    await mount();
    expect(q('[data-testid="video-vid1"]')).not.toBeNull();
    expect(q('[data-testid="photo-ptr1"]')).not.toBeNull();
  });

  it('deletes the album keeping its folder by default', async () => {
    await mount();
    await click(q('[data-action="delete-album"]'));
    const dialog = q('[data-testid="delete-album-dialog"]')!;
    expect(dialog.textContent).toContain('Are you sure?');
    expect((dialog.querySelector('[data-testid="keep-folder"]') as HTMLInputElement).checked).toBe(true);
    await click(dialog.querySelector('[data-action="confirm-delete-album"]'));
    expect(calls(/^\/api\/albums\/alb_1\?.*keep_folder=1/, 'DELETE')).toHaveLength(1);
    expect(location).toBe('/album');
  });

  it('gives a viewer no selection, Share, Upload reason aside', async () => {
    detail = { access: 'viewer', members: [], home_folder: { id: 'fo_home', state: 'ok', can_upload: false, reason: 'role' } };
    await mount();
    expect(q('[data-action="share"]')).toBeNull();
    expect(q('[data-action="add-photos"]')).toBeNull();
    expect(q('[data-reason="role"]')!.textContent).toBe("Your role in this album can't add photos.");
    await selectTile('ptr1');
    expect(q('[data-action="remove-from-album"]')).toBeNull();
  });

  it('says so when the album is not available', async () => {
    apiMock.mockImplementation((p: string) => {
      if (p.startsWith('/api/albums/alb_1?')) return Promise.reject(new ApiError(404, JSON.stringify({ error: 'not_found' })));
      return Promise.resolve({ ok: true, files: [], folders: [], permissions: {} });
    });
    await mount();
    expect(document.body.textContent).toContain("This album isn't available");
    expect(q('[data-testid="error-state"]')).toBeNull();
  });

  it('a failed load that is not a 404/403 shows the error with Try again, not "not available", and Try again refetches', async () => {
    const base = apiMock.getMockImplementation()!;
    let fail = true;
    apiMock.mockImplementation((p: string, init?: RequestInit) => {
      if (fail && p.startsWith('/api/albums/alb_1?')) return Promise.reject(new ApiError(500, JSON.stringify({ error: 'Something broke on our side.' })));
      return base(p, init);
    });
    await mount();
    expect(q('[data-testid="error-state"]')).not.toBeNull();
    expect(document.body.textContent).not.toContain("This album isn't available");

    fail = false;
    const before = calls(/^\/api\/albums\/alb_1\?/).length;
    await click([...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again')) ?? null);
    expect(calls(/^\/api\/albums\/alb_1\?/).length).toBe(before + 1);
    expect(q('[data-testid="error-state"]')).toBeNull();
    expect(q('h1')!.textContent).toBe('Summer');
  });
});

describe('Album detail right-click menu', () => {
  const openMenu = async (id: string) => {
    await act(async () => { q(`[data-testid="photo-${id}"]`)!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 30, clientY: 30 })); });
    await flush();
  };
  const item = (label: string) => [...document.body.querySelectorAll<HTMLElement>('[role=menu] [role=menuitem]')].find((b) => b.textContent === label) ?? null;

  it('has the Files items and Remove from album, which removes a pointed-at photo', async () => {
    await mount();
    await openMenu('ptr1');
    expect(item('View')).not.toBeNull();
    // The role here holds no rename/delete permission, so Files' gating hides those.
    expect(item('Rename')).toBeNull();
    expect(item('Delete')).toBeNull();
    await click(item('Remove from album'));
    const del = calls('/api/albums/alb_1/items', 'DELETE');
    expect(del).toHaveLength(1);
    expect(bodyOf(del[0])).toEqual({ workspace_id: 'ws_1', file_ids: ['ptr1'] });
  });

  it('Remove from album on a home-folder photo opens the move-or-delete dialog', async () => {
    await mount();
    await openMenu('home1');
    await click(item('Remove from album'));
    expect(q('[data-testid="remove-from-album-dialog"]')).not.toBeNull();
  });

  it('a viewer gets no Remove from album', async () => {
    detail = { access: 'viewer', members: [], home_folder: { id: 'fo_home', state: 'ok', can_upload: false, reason: 'role' } };
    await mount();
    await openMenu('ptr1');
    expect(item('View')).not.toBeNull();
    expect(item('Remove from album')).toBeNull();
  });
});

describe('Album detail by layout', () => {
  const openMenu = async (id: string) => {
    await act(async () => { q(`[data-testid="photo-${id}"]`)!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 30, clientY: 30 })); });
    await flush();
  };
  const item = (label: string) => [...document.body.querySelectorAll<HTMLElement>('[role=menu] [role=menuitem]')].find((b) => b.textContent === label) ?? null;

  it('a Gallery album (or one with no layout, an older API) draws the timeline as before, with the Gallery badge', async () => {
    await mount();
    expect(q('[data-layout-badge]')!.getAttribute('data-layout-badge')).toBe('gallery');
    expect(q('[data-testid="route-map"]')).toBeNull();
    expect(calls(/^\/api\/albums\/alb_1\/places/)).toHaveLength(0);
    expect(q('[data-testid="photo-ptr1"]')).not.toBeNull();
  });

  it('a Story album shows its title once, on the cover, with one h1 and the header actions kept', async () => {
    layout = 'story';
    await mount();
    expect(document.body.querySelectorAll('h1')).toHaveLength(1);
    expect(q('[data-story-hero] h1')!.textContent).toBe('Summer');
    expect([...document.body.querySelectorAll('h1,h2,h3')].filter((e) => e.textContent === 'Summer')).toHaveLength(1);
    expect(q('[data-layout-badge]')!.getAttribute('data-layout-badge')).toBe('story');
    expect(q('[data-testid="album-count"]')).not.toBeNull();
  });

  it('a Trip album draws the route map, the numbered place, then No location, with the Trip badge', async () => {
    layout = 'trip';
    await mount();
    expect(q('[data-layout-badge]')!.getAttribute('data-layout-badge')).toBe('trip');
    expect(q('h1')!.textContent).toBe('Summer');
    expect(q('[data-testid="route-map"]')!.textContent).toBe('Kaş');
    const hs = [...document.body.querySelectorAll('[data-testid="album-timeline"] h2')];
    expect(hs).toHaveLength(2);
    expect(hs[0].querySelector('[data-marker]')!.textContent).toBe('1');
    expect(hs[1].textContent).toBe('No location');
    expect(q('[data-trip-section="no-location"] [data-testid="photo-home1"]')).not.toBeNull();
  });

  it('a Trip album header reads dates, photos and places; no place count without a located photo', async () => {
    layout = 'trip';
    await mount();
    expect(q('[data-testid="album-count"]')!.textContent).toBe('Jun 2025 · 2 photos · 1 place');
  });

  it('a Trip album with no located photo still shows its dates, and no places part', async () => {
    layout = 'trip';
    const saved = PLACES.sections;
    PLACES.sections = [];
    try {
      await mount();
      expect(q('[data-testid="album-count"]')!.textContent).toBe('Jun 2025 · 2 photos');
    } finally { PLACES.sections = saved; }
  });

  it('the unnamed place is a section but not counted as a place', async () => {
    layout = 'trip';
    const saved = PLACES.sections;
    PLACES.sections = [...saved, { ...saved[0], key: 'unknown', name: 'Unnamed place' }];
    try {
      await mount();
      expect(q('[data-testid="album-count"]')!.textContent).toBe('Jun 2025 · 2 photos · 1 place');
    } finally { PLACES.sections = saved; }
  });

  it('selecting a Trip tile and removing it works as in Gallery', async () => {
    layout = 'trip';
    await mount();
    await selectTile('ptr1');
    await click(q('[data-action="remove-from-album"]'));
    const del = calls('/api/albums/alb_1/items', 'DELETE');
    expect(del).toHaveLength(1);
    expect(bodyOf(del[0])).toEqual({ workspace_id: 'ws_1', file_ids: ['ptr1'] });
  });

  it('right-click Remove from album on a Trip tile removes it, and a home-folder one opens move-or-delete', async () => {
    layout = 'trip';
    await mount();
    await openMenu('ptr1');
    await click(item('Remove from album'));
    expect(bodyOf(calls('/api/albums/alb_1/items', 'DELETE')[0])).toEqual({ workspace_id: 'ws_1', file_ids: ['ptr1'] });
    await openMenu('home1');
    await click(item('Remove from album'));
    expect(q('[data-testid="remove-from-album-dialog"]')).not.toBeNull();
  });

  it('the viewer on a Trip walks the places in route order, then No location', async () => {
    layout = 'trip';
    await mount();
    await click(q('[data-testid="photo-ptr1"]'));
    expect(q('[data-testid="viewer"]')).not.toBeNull();
    const props = viewerProps.mock.calls.at(-1)![0] as { files: { id: string }[] };
    expect(props.files.map((f) => f.id)).toEqual(['ptr1', 'home1']);
  });

  it('Change kind shows for the owner and an editor, opens its dialog, and is absent for a contributor or viewer', async () => {
    await mount();
    await click(q('[data-action="change-kind"]'));
    expect(q('[data-testid="change-layout-dialog"]')).not.toBeNull();
    act(() => root!.unmount()); container?.remove(); root = null;

    for (const access of ['editor', 'contributor', 'viewer']) {
      detail = { access, members: [], home_folder: { id: 'fo_home', state: 'ok', can_upload: false, reason: 'role' } };
      await mount();
      expect(q('[data-action="change-kind"]') !== null).toBe(access === 'editor');
      act(() => root!.unmount()); container?.remove(); root = null;
    }
  });
});

const { useSession } = await import('@/stores/session');

describe('Album detail: share links', () => {
  type Perms = Record<string, boolean>;
  let perms: Perms;
  let links: unknown[];
  const LIVE = {
    id: 'sh_1', token: 'tok1', url: 'https://dosya.dev/s/tok1', created_by: 'u_me', created_at: 1, live: true, revoked: false,
    expires_at: null, password_protected: false, max_downloads: null, lock_mode: 'none', strip_metadata: true, title: null, message: null,
    comments_on: true, reactions_on: true, show_places: false, notify_owner: true, counts: { views: 0, downloads: 0, comments: 0, hearts: 0 },
    can: { edit: true, revoke: true, moderate: true, see_token: true },
  };

  const withLinks = (flag: 0 | 1) => {
    useSession.setState({ workspaces: [{ id: 'ws_1', album_enabled: 1, album_links_enabled: flag, e2ee_mode: 0 }] } as never);
    const base = apiMock.getMockImplementation()!;
    apiMock.mockImplementation((p: string, init?: RequestInit) => {
      if (p.startsWith('/api/me/permissions')) return Promise.resolve({ ok: true, user_id: 'u_me', role_id: 'role_member', permissions: perms });
      if (p.startsWith('/api/albums/alb_1/links?')) return Promise.resolve({ ok: true, links });
      if (/^\/api\/albums\/alb_1\/links\/sh_\d\/comments\?/.test(p)) return Promise.resolve({ ok: true, comments: [], older_cursor: null });
      return base(p, init);
    });
  };
  const menuItem = (label: string) => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => e.textContent?.includes(label)) ?? null;
  const openMenu = async (el: Element | null) => {
    expect(el).not.toBeNull();
    await act(async () => {
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
        el!.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }));
      }
    });
    await flush();
  };

  beforeEach(() => {
    perms = { access_album: true, create_share_links: true };
    links = [];
  });
  afterEach(() => useSession.setState({ workspaces: null }));

  it('offers Share link… in the More menu to an owner with create_share_links, opening the link dialog', async () => {
    withLinks(1);
    await mount();
    await openMenu(q('[data-testid="album-more"]'));
    await click(menuItem('Share link…'));
    expect(q('[data-testid="album-link-dialog"]')!.textContent).toContain('Share this album by link');
  });

  it('hides Share link… when the flag is off, for a contributor, and without create_share_links', async () => {
    withLinks(0);
    await mount();
    expect(q('[data-testid="album-more"]')).toBeNull();
    expect(calls(/^\/api\/albums\/alb_1\/links/)).toHaveLength(0);
    act(() => root!.unmount()); root = null; container?.remove();

    withLinks(1);
    detail = { access: 'contributor', members: [], home_folder: { id: 'fo_home', state: 'ok', can_upload: true, reason: null } };
    await mount();
    expect(q('[data-testid="album-more"]')).toBeNull();
    act(() => root!.unmount()); root = null; container?.remove();

    detail = { access: 'editor', members: [], home_folder: { id: 'fo_home', state: 'ok', can_upload: true, reason: null } };
    perms = { access_album: true, create_share_links: false };
    await mount();
    expect(q('[data-testid="album-more"]')).toBeNull();
  });

  it('shows the badge only with a live link, and Link activity opens the panel', async () => {
    withLinks(1);
    links = [{ ...LIVE, live: false }];
    await mount();
    expect(q('[data-testid="album-link-badge"]')).toBeNull();
    expect(q('[data-action="link-activity"]')).not.toBeNull();
    act(() => root!.unmount()); root = null; container?.remove();

    links = [LIVE, { ...LIVE, id: 'sh_2' }];
    await mount();
    expect(q('[data-testid="album-link-badge"]')!.textContent).toContain('Shared by 2 links');
    await click(q('[data-action="link-activity"]'));
    expect(q('[data-testid="link-activity-panel"]')!.textContent).toContain('Link activity');
  });

  it('opens Link activity on the link a notification names (?activity=)', async () => {
    withLinks(1);
    links = [LIVE, { ...LIVE, id: 'sh_2' }];
    await mount('/album/alb_1?activity=sh_2');
    expect(q('[data-testid="link-activity-panel"]')).not.toBeNull();
    expect((q('[data-testid="activity-link-select"]') as HTMLSelectElement | null)?.value).toBe('sh_2');
  });

  it('closing Link activity drops ?activity= from the address', async () => {
    withLinks(1);
    links = [LIVE, { ...LIVE, id: 'sh_2' }];
    await mount('/album/alb_1?activity=sh_2');
    expect(q('[data-testid="link-activity-panel"]')).not.toBeNull();
    expect(locationSearch).toContain('activity=sh_2');
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await flush();
    expect(q('[data-testid="link-activity-panel"]')).toBeNull();
    expect(locationSearch).not.toContain('activity=');
  });

  it('opens the links dialog for a caller who may only revoke (no create_share_links)', async () => {
    withLinks(1);
    perms = { access_album: true, create_share_links: false };
    links = [{ ...LIVE, token: null, url: null, can: { edit: false, revoke: true, moderate: false, see_token: false } }];
    await mount();
    await click(q('[data-testid="album-link-badge"]'));
    const dialog = q('[data-testid="album-link-dialog"]')!;
    expect(dialog.querySelector('[data-action="revoke-link"]')).not.toBeNull();
    expect(dialog.querySelector('[data-action="edit-link"]')).toBeNull();
    expect(dialog.querySelector('[data-action="new-link"]')).toBeNull();
  });

  it('says the link is paused while the home folder is in Trash', async () => {
    withLinks(1);
    links = [{ ...LIVE, live: false }];
    detail = { access: 'owner', members: [], home_folder: { id: 'fo_home', state: 'trashed', can_upload: true, reason: null } };
    await mount();
    expect(q('[data-testid="album-links-paused-banner"]')!.textContent).toBe(
      "Your album link is paused because the album's folder is in Trash. Restore the folder to turn it back on.");
    act(() => root!.unmount()); root = null; container?.remove();

    links = [{ ...LIVE, live: false, revoked: true }];
    await mount();
    expect(q('[data-testid="album-links-paused-banner"]')).toBeNull();
  });
});
