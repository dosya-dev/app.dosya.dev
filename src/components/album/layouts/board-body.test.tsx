import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/components/video-poster', () => ({ VideoPoster: () => null }));
vi.mock('@/components/file-preview-image', () => ({ FilePreviewImage: (p: { fileId: string; className?: string }) => <img data-testid={`img-${p.fileId}`} className={p.className} alt="" /> }));

const { BoardBody } = await import('./board-body');
type Props = import('./types').AlbumBodyProps;

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const photo = (id: string, iso: string) => ({
  id, name: `${id}.jpg`, size_bytes: 1000, mime_type: 'image/jpeg', folder_id: 'fo_1', created_at: at(iso), updated_at: at(iso),
  current_version: 1, lock_mode: null, taken_at: at(iso), taken_is_wall_clock: false,
});
// Upload order, newest first, across two months: the body must not regroup them.
const FILES = [photo('a', '2025-08-03T12:00:00Z'), photo('b', '2025-06-14T10:00:00Z'), photo('c', '2025-08-01T09:00:00Z')];

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => { if (root) act(() => root!.unmount()); container?.remove(); root = null; container = null; });
beforeEach(() => { document.body.innerHTML = ''; });

async function mount(over: Partial<Props> = {}, itemOver: Record<string, unknown> = {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const props: Props = {
    albumId: 'alb_1',
    items: { months: [{ key: '2025-08', label: 'August 2025', count: 2, files: [FILES[0], FILES[1]] }, { key: '2025-06', label: 'June 2025', count: 1, files: [FILES[2]] }], counts: {}, hasMore: false, isLoading: false, isLoadingMore: false, isPlaceholder: false, error: null, loadMore: vi.fn(), refresh: vi.fn(), ...itemOver } as unknown as Props['items'],
    selected: new Set(), selectable: true, favourites: new Set(), activeId: null,
    onOpen: vi.fn(), onToggleSelect: vi.fn(), onSelectMany: vi.fn(), onFavourite: vi.fn(), onContextMenu: vi.fn(), ...over,
  };
  await act(async () => { root!.render(<MemoryRouter><BoardBody {...props} /></MemoryRouter>); });
  return props;
}
const q = (s: string) => document.body.querySelector<HTMLElement>(s);

describe('BoardBody', () => {
  it('draws the tiles in the order given, with no day or month headings', async () => {
    const onFilesChange = vi.fn();
    await mount({ onFilesChange });
    const ids = [...document.body.querySelectorAll('[data-testid^="photo-"]')].map((e) => e.getAttribute('data-testid'));
    expect(ids).toEqual(['photo-a', 'photo-b', 'photo-c']);
    expect(document.body.querySelectorAll('h2,h3')).toHaveLength(0);
    expect(document.body.textContent).not.toContain('August 2025');
    expect(onFilesChange.mock.calls.at(-1)![0].map((f: { id: string }) => f.id)).toEqual(['a', 'b', 'c']);
  });

  it('is a column mosaic whose tiles keep their own shape', async () => {
    await mount({}, { months: [{ key: '2025-08', label: 'August 2025', count: 5, files: ['a', 'b', 'c', 'd', 'e'].map((id) => photo(id, '2025-08-03T12:00:00Z')) }] });
    expect(q('[data-board-grid]')!.className).toContain('columns-2');
    expect(q('[data-board-grid]')!.className).toContain('xl:columns-5');
    const tile = q('[data-testid="photo-a"]')!;
    expect(tile.className).not.toContain('aspect-square');
    expect(tile.parentElement!.className).toContain('break-inside-avoid');
    expect(q('[data-testid="img-a"]')!.className).toContain('h-auto');
  });

  it('with 3 photos the grid never asks for more than 3 columns', async () => {
    await mount();
    const cls = q('[data-board-grid]')!.className;
    expect(cls).toContain('sm:columns-3');
    expect(cls).not.toContain('lg:columns-4');
    expect(cls).not.toContain('xl:columns-5');
  });

  it('with one photo the grid is one column', async () => {
    await mount({}, { months: [{ key: '2025-08', label: 'August 2025', count: 1, files: [FILES[0]] }] });
    const cls = q('[data-board-grid]')!.className;
    expect(cls).toContain('columns-1');
    expect(cls).not.toContain('columns-2');
  });

  it('click opens, ctrl-click selects, star favourites, right-click opens the menu', async () => {
    const p = await mount();
    const tile = q('[data-testid="photo-a"]')!;
    await act(async () => { tile.click(); });
    expect(p.onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
    await act(async () => { tile.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })); });
    expect(p.onToggleSelect).toHaveBeenCalledWith('a');
    await act(async () => { tile.querySelector<HTMLButtonElement>('button[aria-pressed]')!.click(); });
    expect(p.onFavourite).toHaveBeenCalledWith('a');
    await act(async () => { tile.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })); });
    expect(p.onContextMenu).toHaveBeenCalled();
  });

  it('shows Load more when there is more', async () => {
    const loadMore = vi.fn();
    await mount({}, { hasMore: true, loadMore });
    const btn = [...document.body.querySelectorAll('button')].find((b) => b.textContent?.includes('Load more'))!;
    await act(async () => { btn.click(); });
    expect(loadMore).toHaveBeenCalled();
  });
});
