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
const toastMock = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn(), error: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast: toastMock }));

const { MemoryStory, MEMORY_PHOTO_MS } = await import('./memory-story');
const { ApiError } = await import('@/api/client');
type Card = import('@/lib/album-api').MemoryCard;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

// 2023-12-09 10:00 / 11:00 / 12:00 camera wall clock (read in UTC).
const T0 = Date.UTC(2023, 11, 9, 10) / 1000;
const photo = (id: string, taken: number) => ({
  id, name: `${id}.jpg`, size_bytes: 1000, mime_type: 'image/jpeg', folder_id: null, created_at: taken, updated_at: taken,
  current_version: 1, lock_mode: 'none', taken_at: taken, taken_is_wall_clock: true,
});
const CARD: Card = {
  key: 'otd:2023-12-09', kind: 'on_this_day', title_parts: { years_ago: 3, window: 'day' }, from: T0, to: T0 + 7200, count: 3, cover_file_id: 'p1', years_ago: 3,
};
const ITEMS = [photo('p1', T0), photo('p2', T0 + 3600), photo('p3', T0 + 7200)];

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const onClose = vi.fn();

function setReducedMotion(on: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (q: string) => ({
      matches: on && q.includes('reduce'), media: q, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    }),
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  setReducedMotion(false);
  onClose.mockReset();
  toastMock.success.mockReset(); toastMock.info.mockReset(); toastMock.error.mockReset();
  apiMock.mockReset();
  apiMock.mockImplementation((p: string, init?: RequestInit) => {
    if (p.startsWith('/api/albums/memories/items')) return Promise.resolve({ ok: true, card: CARD, items: ITEMS });
    if (p === '/api/albums' && init?.method === 'POST') return Promise.resolve({ ok: true, album: { id: 'alb_new', title: '3 years ago' } });
    return Promise.resolve({ ok: true, rev: 2 });
  });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  vi.useRealTimers();
});

const flush = async () => {
  for (let i = 0; i < 6; i++) await act(async () => { await vi.advanceTimersByTimeAsync(1); });
};

async function mount(dir?: 'rtl') {
  container = document.createElement('div');
  if (dir) container.setAttribute('dir', dir);
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <MemoryStory wsId="ws_1" card={CARD} onClose={onClose} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

const story = () => document.querySelector<HTMLElement>('[data-testid="memory-story"]')!;
const index = () => Number(story().dataset.index);
const key = async (k: string) => {
  await act(async () => { story().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });
  await flush();
};
const click = async (el: Element | null) => {
  expect(el).not.toBeNull();
  await act(async () => { (el as HTMLElement).click(); });
  await flush();
};
const byLabel = (l: string) => document.querySelector<HTMLElement>(`[aria-label="${l}"]`);
const menuItem = (label: string) => [...document.querySelectorAll<HTMLElement>('[role=menu] [role=menuitem]')].find((b) => b.textContent === label) ?? null;
const callsTo = (path: string, method: string) =>
  apiMock.mock.calls.filter((c) => c[0] === path && (c[1] as RequestInit | undefined)?.method === method).map((c) => JSON.parse(String((c[1] as RequestInit).body)));

describe('MemoryStory', () => {
  it('is a modal dialog named by the memory title, reading the items of its key', async () => {
    await mount();
    expect(story().getAttribute('role')).toBe('dialog');
    expect(story().getAttribute('aria-modal')).toBe('true');
    expect(story().getAttribute('aria-label')).toBe('3 years ago');
    const path = apiMock.mock.calls.map((c) => c[0] as string).find((p) => p.startsWith('/api/albums/memories/items'))!;
    const q = new URLSearchParams(path.split('?')[1]);
    expect(q.get('key')).toBe('otd:2023-12-09');
    expect(q.has('tz_offset')).toBe(true);
    expect(q.get('date')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(document.querySelector('[data-testid="memory-position"]')!.textContent).toBe('Photo 1 of 3');
  });

  it('moves on after 5 s per photo and stays on the last one', async () => {
    await mount();
    expect(index()).toBe(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(MEMORY_PHOTO_MS - 50); });
    expect(index()).toBe(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(index()).toBe(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(MEMORY_PHOTO_MS); });
    expect(index()).toBe(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(MEMORY_PHOTO_MS * 3); });
    expect(index()).toBe(2);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('does not move on by itself with reduced motion; the person steps', async () => {
    setReducedMotion(true);
    await mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(MEMORY_PHOTO_MS * 3); });
    expect(index()).toBe(0);
    await key('ArrowRight');
    expect(index()).toBe(1);
  });

  it('ArrowRight goes to the next photo and ArrowLeft back, in a left-to-right layout', async () => {
    await mount();
    await key('ArrowRight');
    expect(index()).toBe(1);
    await key('ArrowLeft');
    expect(index()).toBe(0);
  });

  it('ArrowRight goes back and ArrowLeft forward with dir="rtl"', async () => {
    await mount('rtl');
    await key('ArrowLeft');
    expect(index()).toBe(1);
    await key('ArrowRight');
    expect(index()).toBe(0);
  });

  it('the end-half tap zone goes forward and the start-half zone back (logical sides)', async () => {
    await mount();
    const next = document.querySelector('[data-testid="memory-zone-next"]')!;
    const prev = document.querySelector('[data-testid="memory-zone-previous"]')!;
    expect(next.className).toContain('end-0');
    expect(prev.className).toContain('start-0');
    await click(next);
    expect(index()).toBe(1);
    await click(prev);
    expect(index()).toBe(0);
  });

  it('Space pauses and resumes, keeping the rest of the photo time', async () => {
    await mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    await key(' ');
    expect(story().dataset.paused).toBe('true');
    expect(byLabel('Play')).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(MEMORY_PHOTO_MS * 2); });
    expect(index()).toBe(0);
    await key(' ');
    expect(story().dataset.paused).toBe('false');
    await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
    expect(index()).toBe(1);
  });

  it('opening the ⋯ menu pauses the story', async () => {
    await mount();
    await click(byLabel('More options'));
    expect(document.querySelector('[role=menu]')).not.toBeNull();
    expect(story().dataset.paused).toBe('true');
    await act(async () => { await vi.advanceTimersByTimeAsync(MEMORY_PHOTO_MS * 2); });
    expect(index()).toBe(0);
  });

  it('Escape closes the story', async () => {
    await mount();
    await key('Escape');
    expect(onClose).toHaveBeenCalled();
  });

  it('Save as album creates a private Story album with the memory photos and offers to open it', async () => {
    await mount();
    await click(byLabel('More options'));
    await click(menuItem('Save as album'));
    expect(callsTo('/api/albums', 'POST')).toEqual([{ workspace_id: 'ws_1', title: '3 years ago', layout: 'story', file_ids: ['p1', 'p2', 'p3'] }]);
    expect(toastMock.success).toHaveBeenCalledWith('We saved this memory as an album.', undefined, expect.objectContaining({ action: expect.objectContaining({ label: 'Open album' }) }));
  });

  it('Hide this memory dismisses its key, closes, and Undo undismisses it', async () => {
    await mount();
    await click(byLabel('More options'));
    await click(menuItem('Hide this memory'));
    expect(callsTo('/api/albums/memories/dismiss', 'POST')).toEqual([{ workspace_id: 'ws_1', key: 'otd:2023-12-09' }]);
    expect(onClose).toHaveBeenCalled();
    const [msg, , opts] = toastMock.info.mock.calls[0] as [string, undefined, { action: { label: string; onClick: () => void } }];
    expect(msg).toBe("We won't show this memory again.");
    expect(opts.action.label).toBe('Undo');
    await act(async () => { opts.action.onClick(); });
    await flush();
    expect(callsTo('/api/albums/memories/dismiss', 'DELETE')).toEqual([{ workspace_id: 'ws_1', key: 'otd:2023-12-09' }]);
  });

  it("Don't show memories from this day dismisses day:MM-DD of the current photo and closes", async () => {
    await mount();
    await click(byLabel('More options'));
    await click(menuItem("Don't show memories from this day"));
    expect(callsTo('/api/albums/memories/dismiss', 'POST')).toEqual([{ workspace_id: 'ws_1', key: 'day:12-09' }]);
    expect(onClose).toHaveBeenCalled();
  });

  it("Don't show this photo in Memories hides it and drops it from the story", async () => {
    await mount();
    await key('ArrowRight');
    await click(byLabel('More options'));
    await click(menuItem("Don't show this photo in Memories"));
    expect(callsTo('/api/albums/memories/hidden-files', 'POST')).toEqual([{ workspace_id: 'ws_1', file_ids: ['p2'] }]);
    expect(document.querySelector('[data-testid="memory-position"]')!.textContent).toBe('Photo 2 of 2');
    expect(onClose).not.toHaveBeenCalled();
    expect(toastMock.info).toHaveBeenCalledWith("We won't show this photo in Memories.");
  });

  it('a failed load shows a calm message with Try again', async () => {
    apiMock.mockImplementation(() => Promise.reject(new (class extends Error {})('429')));
    await mount();
    expect(document.querySelector('[data-testid="memory-error"]')!.textContent).toContain("We couldn't load this memory. Try again.");
  });
});

describe('MemoryStory fix round 1', () => {
  /** After the first write, the items route answers 404 (the rebuilt card fell under its minimum). */
  const goneAfterWrite = () => {
    let wrote = false;
    apiMock.mockImplementation((p: string, init?: RequestInit) => {
      if (init?.method) { wrote = true; return Promise.resolve({ ok: true, rev: 2 }); }
      if (p.startsWith('/api/albums/memories/items')) {
        return wrote ? Promise.reject(new ApiError(404, JSON.stringify({ error: 'Memory not found' }))) : Promise.resolve({ ok: true, card: CARD, items: ITEMS });
      }
      return Promise.resolve({ ok: true });
    });
  };
  const itemReads = () => apiMock.mock.calls.filter((c) => (c[0] as string).startsWith('/api/albums/memories/items')).length;

  it('hiding a photo keeps the story going even if the card is gone on the server', async () => {
    goneAfterWrite();
    await mount();
    await key('ArrowRight');
    await click(byLabel('More options'));
    await click(menuItem("Don't show this photo in Memories"));
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(document.querySelector('[data-testid="memory-error"]')).toBeNull();
    expect(document.querySelector('[data-testid="memory-position"]')!.textContent).toBe('Photo 2 of 2');
    expect(itemReads()).toBe(1);
  });

  it('hiding the memory closes without ever showing the error stage', async () => {
    goneAfterWrite();
    await mount();
    await click(byLabel('More options'));
    await click(menuItem('Hide this memory'));
    expect(onClose).toHaveBeenCalled();
    expect(document.querySelector('[data-testid="memory-error"]')).toBeNull();
    expect(itemReads()).toBe(1);
  });

  it('Space on a focused button inside is left to the button; on the panel it pauses', async () => {
    await mount();
    const next = document.querySelector<HTMLElement>('[data-testid="memory-next"]')!;
    next.focus();
    await act(async () => { next.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })); });
    await flush();
    expect(story().dataset.paused).toBe('false');
    await key(' ');
    expect(story().dataset.paused).toBe('true');
  });

  it('a photo that takes the place of a hidden one gets its full 5 s', async () => {
    await mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    await click(byLabel('More options'));
    await click(menuItem("Don't show this photo in Memories"));
    expect(index()).toBe(0);
    expect(document.querySelector('[data-testid="memory-position"]')!.textContent).toBe('Photo 1 of 2');
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(index()).toBe(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(MEMORY_PHOTO_MS - 2400); });
    expect(index()).toBe(1);
  });

  it('shows labelled previous and next buttons on the logical sides', async () => {
    await mount();
    const prev = document.querySelector<HTMLButtonElement>('[data-testid="memory-previous"]')!;
    const next = document.querySelector<HTMLButtonElement>('[data-testid="memory-next"]')!;
    expect(prev.getAttribute('aria-label')).toBe('Previous photo');
    expect(next.getAttribute('aria-label')).toBe('Next photo');
    expect(prev.className).toContain('start-2');
    expect(next.className).toContain('end-2');
    expect(prev.querySelector('svg')!.getAttribute('class')).toContain('rtl:-scale-x-100');
    expect(prev.getAttribute('aria-disabled')).toBe('true');
    await click(prev);
    expect(index()).toBe(0);
    await click(next);
    expect(index()).toBe(1);
    await click(prev);
    expect(index()).toBe(0);
  });
});

describe('MemoryStory final review', () => {
  const itemReads = () => apiMock.mock.calls.filter((c) => (c[0] as string).startsWith('/api/albums/memories/items'));

  it('does not re-read its photos on window focus or reconnect', async () => {
    let fail = false;
    apiMock.mockImplementation((p: string) => {
      if (p.startsWith('/api/albums/memories/items')) {
        return fail ? Promise.reject(new ApiError(404, JSON.stringify({ error: 'Memory not found' }))) : Promise.resolve({ ok: true, card: CARD, items: ITEMS });
      }
      return Promise.resolve({ ok: true, rev: 2 });
    });
    await mount();
    fail = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    const { focusManager, onlineManager } = await import('@tanstack/react-query');
    await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true); });
    await act(async () => { onlineManager.setOnline(false); onlineManager.setOnline(true); });
    await flush();
    focusManager.setFocused(undefined);
    expect(itemReads()).toHaveLength(1);
    expect(document.querySelector('[data-testid="memory-error"]')).toBeNull();
  });

  it('keeps showing its photos when a re-read fails', async () => {
    let fail = false;
    apiMock.mockImplementation((p: string) => {
      if (p.startsWith('/api/albums/memories/items')) {
        return fail ? Promise.reject(new ApiError(404, JSON.stringify({ error: 'Memory not found' }))) : Promise.resolve({ ok: true, card: CARD, items: ITEMS });
      }
      return Promise.resolve({ ok: true, rev: 2 });
    });
    const qc = await mountWith();
    fail = true;
    await act(async () => { await qc.refetchQueries({ queryKey: ['album-memories', 'ws_1'] }).catch(() => {}); });
    await flush();
    expect(itemReads().length).toBe(2);
    expect(document.querySelector('[data-testid="memory-error"]')).toBeNull();
    expect(document.querySelector('[data-testid="memory-position"]')!.textContent).toBe('Photo 1 of 3');
  });

  it('crossing midnight while open does not re-read the card for the new day', async () => {
    vi.setSystemTime(new Date(2026, 11, 9, 23, 59, 50));
    await mount();
    const firstDate = new URLSearchParams(itemReads()[0][0].split('?')[1]).get('date');
    expect(firstDate).toBe('2026-12-09');
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    await key('ArrowRight');
    await key(' ');
    expect(itemReads()).toHaveLength(1);
    expect(document.querySelector('[data-testid="memory-error"]')).toBeNull();
  });

  it('focus stays on Next after the story moves onto the last photo', async () => {
    await mount();
    const next = document.querySelector<HTMLButtonElement>('[data-testid="memory-next"]')!;
    await key('ArrowRight');
    next.focus();
    expect(document.activeElement).toBe(next);
    await act(async () => { await vi.advanceTimersByTimeAsync(MEMORY_PHOTO_MS + 50); });
    expect(index()).toBe(2);
    expect(next.getAttribute('aria-disabled')).toBe('true');
    expect(next.disabled).toBe(false);
    expect(document.activeElement).toBe(next);
    await click(next);
    expect(index()).toBe(2);
  });

  it('Space after a click on a tap zone pauses and stays on the photo, even if the zone took focus', async () => {
    await mount();
    const zone = document.querySelector<HTMLElement>('[data-testid="memory-zone-next"]')!;
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    await act(async () => { zone.dispatchEvent(down); });
    expect(down.defaultPrevented).toBe(true);
    await click(zone);
    expect(index()).toBe(1);
    zone.focus();
    const space = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    await act(async () => { zone.dispatchEvent(space); });
    await flush();
    expect(space.defaultPrevented).toBe(true);
    expect(story().dataset.paused).toBe('true');
    expect(index()).toBe(1);
  });
});

async function mountWith(): Promise<QueryClient> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <MemoryStory wsId="ws_1" card={CARD} onClose={onClose} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
  return qc;
}
