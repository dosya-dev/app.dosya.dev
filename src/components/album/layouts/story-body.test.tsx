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
vi.mock('@/components/video-poster', () => ({ VideoPoster: () => null }));
vi.mock('@/components/file-preview-image', () => ({ FilePreviewImage: (p: { fileId: string }) => <span data-testid={`img-${p.fileId}`} /> }));

const { StoryBody } = await import('./story-body');
const { useWorkspace } = await import('@/stores/workspace');
type Props = import('./story-body').StoryBodyProps;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // The machine zone must not matter: days are UTC days.
  process.env.TZ = 'America/Los_Angeles';
});

const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const photo = (id: string, iso: string) => ({
  id, name: `${id}.jpg`, size_bytes: 1000, mime_type: 'image/jpeg', folder_id: 'fo_1', created_at: at(iso), updated_at: at(iso),
  current_version: 1, lock_mode: null, taken_at: at(iso), taken_is_wall_clock: false,
});
// 23:30 UTC on 14 June: still the 14th for a Story, whatever the viewer's zone.
const FILES = [
  photo('a', '2025-06-14T23:30:00Z'), photo('b', '2025-06-14T10:00:00Z'), photo('c', '2025-06-14T09:00:00Z'), photo('d', '2025-06-14T08:00:00Z'),
  photo('e', '2025-08-03T12:00:00Z'),
];
const ALBUM = { id: 'alb_1', title: 'Deniz’s first year', cover_file_id: null } as unknown as Props['album'];

let captions: { day: string; caption: string }[];
let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  captions = [{ day: '2025-06-14', caption: 'First time at the beach.' }];
  useWorkspace.setState({ activeId: 'ws_1' });
  apiMock.mockReset();
  apiMock.mockImplementation((p: string) => {
    if (p.startsWith('/api/albums/alb_1/captions?')) return Promise.resolve({ ok: true, captions });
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

async function mount(over: Partial<Props> = {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const props: Props = {
    albumId: 'alb_1', album: ALBUM, canEdit: false,
    items: { months: [{ key: '2025-06', label: 'June 2025', count: 4, files: FILES.slice(0, 4) }, { key: '2025-08', label: 'August 2025', count: 1, files: FILES.slice(4) }], counts: {}, hasMore: false, isLoading: false, isLoadingMore: false, isPlaceholder: false, error: null, loadMore: vi.fn(), refresh: vi.fn() } as unknown as Props['items'],
    selected: new Set(), selectable: true, favourites: new Set(), activeId: null,
    onOpen: vi.fn(), onToggleSelect: vi.fn(), onSelectMany: vi.fn(), onFavourite: vi.fn(), onContextMenu: vi.fn(), ...over,
  };
  await act(async () => {
    root!.render(
      <QueryClientProvider client={qc}>
        <MemoryRouter><StoryBody {...props} /></MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
  return props;
}

const q = (sel: string) => document.body.querySelector<HTMLElement>(sel);
const putCalls = () => apiMock.mock.calls.filter((c) => (c[1] as { method?: string } | undefined)?.method === 'PUT');

async function typeInto(el: HTMLElement, value: string) {
  const input = el as HTMLInputElement | HTMLTextAreaElement;
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const key = (el: HTMLElement, k: string) => act(async () => {
  el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
});

describe('StoryBody', () => {
  it('groups by UTC day (23:30 UTC stays on its day), first photo large, the rest two per row', async () => {
    await mount();
    const days = [...document.body.querySelectorAll<HTMLElement>('[data-story-day]')];
    expect(days.map((d) => d.dataset.storyDay)).toEqual(['2025-06-14', '2025-08-03']);
    const first = days[0];
    expect(first.querySelectorAll('[data-testid^="photo-"]')).toHaveLength(4);
    expect(first.querySelector('[data-story-large] [data-testid="photo-a"]')).not.toBeNull();
    expect(first.querySelector('[data-story-rest]')!.querySelectorAll('[data-testid^="photo-"]')).toHaveLength(3);
    expect(first.querySelector('[data-story-rest]')!.className).toContain('grid-cols-2');
  });

  it('reports the files in screen order', async () => {
    const onFilesChange = vi.fn();
    await mount({ onFilesChange });
    expect(onFilesChange.mock.calls.at(-1)![0].map((f: { id: string }) => f.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('shows the caption from the API under its day', async () => {
    await mount();
    expect(q('[data-story-day="2025-06-14"]')!.textContent).toContain('First time at the beach.');
  });

  it('an editor sees Add a caption on a day without one, a viewer does not', async () => {
    await mount({ canEdit: true });
    expect(q('[data-story-day="2025-08-03"]')!.textContent).toContain('Add a caption');
    expect(q('[data-story-day="2025-06-14"]')!.textContent).not.toContain('Add a caption');
    act(() => root!.unmount()); container!.remove(); root = null;
    await mount({ canEdit: false });
    expect(document.body.textContent).not.toContain('Add a caption');
  });

  it('Enter saves once (the blur that follows does not save again)', async () => {
    await mount({ canEdit: true });
    await act(async () => { q('[data-story-day="2025-08-03"] [data-story-caption-button]')!.click(); });
    const input = q('[data-story-day="2025-08-03"] [data-story-caption-input]')!;
    await typeInto(input, '  Picnic with both grandmothers.  ');
    await key(input, 'Enter');
    await act(async () => { input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
    await flush();
    const puts = putCalls();
    expect(puts).toHaveLength(1);
    expect(puts[0][0]).toBe('/api/albums/alb_1/captions/2025-08-03');
    expect(JSON.parse((puts[0][1] as { body: string }).body).caption).toBe('Picnic with both grandmothers.');
  });

  it('Enter while an IME is composing does not save', async () => {
    await mount({ canEdit: true });
    await act(async () => { q('[data-story-day="2025-08-03"] [data-story-caption-button]')!.click(); });
    const input = q('[data-story-day="2025-08-03"] [data-story-caption-input]')!;
    await typeInto(input, 'にほん');
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })); });
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true })); });
    await flush();
    expect(putCalls()).toHaveLength(0);
    expect(q('[data-story-caption-input]')).not.toBeNull();
  });

  it('Escape cancels without saving', async () => {
    await mount({ canEdit: true });
    await act(async () => { q('[data-story-day="2025-08-03"] [data-story-caption-button]')!.click(); });
    const input = q('[data-story-day="2025-08-03"] [data-story-caption-input]')!;
    await typeInto(input, 'Nope');
    await key(input, 'Escape');
    await act(async () => { input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
    await flush();
    expect(putCalls()).toHaveLength(0);
    expect(q('[data-story-caption-input]')).toBeNull();
  });

  it('the hero shows the title, the date range and the count, with the cover', async () => {
    await mount({ album: { ...ALBUM, cover_file_id: 'cover1' } as Props['album'] });
    const hero = q('[data-story-hero]')!;
    expect(hero.textContent).toContain('Deniz’s first year');
    expect(hero.textContent).toContain('Story');
    expect(hero.textContent).toMatch(/Jun.*2025.*Aug.*2025/);
    expect(hero.textContent).toContain('5 photos');
    expect(hero.querySelector('[data-testid="img-cover1"]')).not.toBeNull();
  });

  it('the title is the page heading: one h1 on the cover', async () => {
    await mount();
    const h1 = [...document.body.querySelectorAll('h1')];
    expect(h1).toHaveLength(1);
    expect(q('[data-story-hero]')!.contains(h1[0])).toBe(true);
    expect(h1[0].textContent).toBe('Deniz’s first year');
  });

  it('with no cover the first item is the hero image', async () => {
    await mount();
    expect(q('[data-story-hero] [data-testid="img-a"]')).not.toBeNull();
  });

  it('with no cover the hero is the first photo, not a leading video', async () => {
    const video = { ...photo('v', '2025-06-14T23:50:00Z'), name: 'v.mp4', mime_type: 'video/mp4' };
    await mount({
      items: { months: [{ key: '2025-06', label: 'June 2025', count: 2, files: [video, FILES[0]] }], counts: {}, hasMore: false, isLoading: false, isLoadingMore: false, isPlaceholder: false, error: null, loadMore: vi.fn(), refresh: vi.fn() } as unknown as Props['items'],
    });
    expect(q('[data-story-hero] [data-testid="img-a"]')).not.toBeNull();
    expect(q('[data-story-hero] [data-testid="img-v"]')).toBeNull();
  });
});
