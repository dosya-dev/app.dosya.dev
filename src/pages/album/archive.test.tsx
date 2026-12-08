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

const { default: AlbumArchivePage } = await import('./archive');
const { useWorkspace } = await import('@/stores/workspace');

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
        <MemoryRouter initialEntries={['/album/archive']}>
          <AlbumArchivePage />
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

describe('Album Archive', () => {
  it('asks for archived photos only and explains who still sees them', async () => {
    await mount();
    const first = params(libraryPaths()[0]);
    expect(first.get('archived')).toBe('only');
    expect(first.get('kind')).toBe('photos');
    expect(first.has('filter')).toBe(false);
    expect(q('[data-testid="archive-explainer"]')!.textContent)
      .toBe('Archived photos are hidden from your Photos timeline only. Everyone else still sees them.');
    expect(q('[data-month="2025-06"]')).not.toBeNull();

    await click(q('[data-chip="videos"]'));
    const vid = params(libraryPaths().at(-1)!);
    expect(vid.get('kind')).toBe('videos');
    expect(vid.get('archived')).toBe('only');
  });

  it('unarchives the selection and takes it off the Archive list', async () => {
    await mount();
    await click(byLabel('Select b.jpg'));
    expect(q('[data-action="archive"]')).toBeNull();
    await click(q('[data-action="unarchive"]'));
    const calls = callsTo('/api/photos/archive', 'DELETE');
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0][1].body as string)).toEqual({ workspace_id: 'ws_1', file_ids: ['b'] });
    expect(q('[data-testid="photo-b"]')).toBeNull();
    expect(q('[data-testid="photo-a"]')).not.toBeNull();
  });

  it('says so when nothing is archived', async () => {
    const base = apiMock.getMockImplementation()!;
    apiMock.mockImplementation((p: string, init?: RequestInit) =>
      p.startsWith('/api/library') ? Promise.resolve({ ok: true, months: [], next_cursor: null, counts: {}, total: 0 }) : base(p, init));
    await mount();
    expect(document.body.textContent).toContain('Nothing archived yet');
  });
});
