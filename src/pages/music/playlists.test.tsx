import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { default: PlaylistsPage, filterLists } = await import('./playlists');
const { useWorkspace } = await import('@/stores/workspace');
const { useSession } = await import('@/stores/session');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const list = (id: string, over: Record<string, unknown> = {}) => ({
  id, created_by: 'u1', kind: 'playlist', title: `Playlist ${id}`, description: null, cover_file_id: null, home_folder_id: null,
  artist: null, album_type: null, release_date: null, genre: null, created_at: 1, updated_at: 2, access: 'owner', song_count: 3,
  duration_ms: 600_000, cover_file_ids: ['f1'], member_count: 0, is_shared: false, owner_name: 'Firat Kaya', ...over,
});
const LISTS = [
  list('mine'),
  list('shared-by-me', { is_shared: true, member_count: 2 }),
  list('theirs', { access: 'viewer', created_by: 'u2', owner_name: 'Ada Lovelace' }),
];

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  useWorkspace.setState({ activeId: 'ws_1' });
  useSession.setState({ user: { id: 'u1' } } as never);
  apiMock.mockReset();
  apiMock.mockImplementation((p: unknown) => {
    if (typeof p === 'string' && p.startsWith('/api/music/lists?')) return Promise.resolve({ ok: true, lists: LISTS });
    return Promise.resolve({ ok: true });
  });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
});

const flush = async () => {
  for (let i = 0; i < 3; i++) {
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
        <MemoryRouter initialEntries={['/music/playlists']}>
          <Routes><Route path="/music/playlists" element={<PlaylistsPage />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

const cards = () => [...container!.querySelectorAll<HTMLElement>('[data-list-card]')].map((c) => c.getAttribute('data-list-card'));
const click = async (el: Element | null) => { await act(async () => { (el as HTMLElement).click(); }); await flush(); };

describe('filterLists', () => {
  it('applies the album filter rules', () => {
    const all = LISTS as never[];
    expect(filterLists(all, 'all')).toHaveLength(3);
    expect(filterLists(all, 'shared').map((l) => (l as { id: string }).id)).toEqual(['theirs']);
    expect(filterLists(all, 'mine').map((l) => (l as { id: string }).id)).toEqual(['mine']);
  });
});

describe('Playlists page', () => {
  it('filters All / Shared with me / Only me', async () => {
    await mount();
    expect(cards()).toEqual(['mine', 'shared-by-me', 'theirs']);
    await click(container!.querySelector('[data-tab="shared"]'));
    expect(cards()).toEqual(['theirs']);
    await click(container!.querySelector('[data-tab="mine"]'));
    expect(cards()).toEqual(['mine']);
    await click(container!.querySelector('[data-tab="all"]'));
    expect(cards()).toHaveLength(3);
  });

  it('shows the meta line and the Only you and Shared chips', async () => {
    await mount();
    const mine = container!.querySelector('[data-list-card="mine"]')!;
    expect(mine.textContent).toContain('3 songs');
    expect(mine.textContent).toContain('10 min');
    expect(mine.querySelector('[data-tag="private"]')?.textContent).toContain('Only you');
    const shared = container!.querySelector('[data-list-card="shared-by-me"]')!;
    expect(shared.querySelector('[data-tag="shared"]')?.textContent).toContain('Shared · 2');
    expect(container!.querySelector('[data-list-card="theirs"] [data-tag="shared"]')?.textContent).toContain('AL');
  });

  it('has a New playlist button that opens the dialog', async () => {
    await mount();
    await click(container!.querySelector('[data-testid="new-playlist"]'));
    expect(document.body.querySelector('[data-testid="create-playlist-dialog"]')).not.toBeNull();
  });
});
