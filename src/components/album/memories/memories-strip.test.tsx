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

const { MemoriesStrip } = await import('./memories-strip');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const CARDS = [
  { key: 'otd:2023-12-09', kind: 'on_this_day', title_parts: { years_ago: 3, window: 'day' }, from: 1, to: 2, count: 3, cover_file_id: 'c1', years_ago: 3 },
  { key: 'trip:1749722400-1749895200', kind: 'trip_anniversary', title_parts: { years_ago: 1, places: ['Kaş'] }, from: 1, to: 2, count: 9, cover_file_id: 'c2', years_ago: 1 },
];

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let answer: unknown;

beforeEach(() => {
  answer = { ok: true, memories_off: false, cards: CARDS };
  apiMock.mockReset();
  apiMock.mockImplementation((p: string) => {
    if (p.startsWith('/api/albums/memories/items')) return Promise.resolve({ ok: true, card: CARDS[0], items: [] });
    if (p.startsWith('/api/albums/memories')) return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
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
  }
};

async function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
  await act(async () => {
    root!.render(<QueryClientProvider client={qc}><MemoryRouter><MemoriesStrip wsId="ws_1" /></MemoryRouter></QueryClientProvider>);
  });
  await flush();
}

const strip = () => document.querySelector('[data-testid="memories-strip"]');

describe('MemoriesStrip', () => {
  it('asks for the cards with this device zone and local date', async () => {
    await mount();
    const path = apiMock.mock.calls.map((c) => c[0] as string).find((p) => p.startsWith('/api/albums/memories?'))!;
    const q = new URLSearchParams(path.split('?')[1]);
    expect(q.get('workspace_id')).toBe('ws_1');
    expect(q.get('tz_offset')).toBe(String(-new Date().getTimezoneOffset()));
    const d = new Date();
    expect(q.get('date')).toBe(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  });

  it('shows one titled card per memory, labelled for screen readers', async () => {
    await mount();
    expect(strip()).not.toBeNull();
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('[data-memory-key]')];
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Open memory 3 years ago', 'Open memory Kaş, 1 year ago']);
  });

  it('shows "No memories today" with no cards, and nothing with Memories off', async () => {
    answer = { ok: true, memories_off: false, cards: [] };
    await mount();
    expect(strip()).toBeNull();
    const empty = document.querySelector('[data-testid="memories-empty"]');
    expect(empty?.textContent).toContain('No memories today');
    expect(empty?.querySelector('[data-testid="error-state"]')).toBeNull();
    act(() => root!.unmount()); root = null;

    answer = { ok: true, memories_off: true, cards: [] };
    await mount();
    expect(strip()).toBeNull();
    expect(document.querySelector('[data-testid="memories-empty"]')).toBeNull();
    act(() => root!.unmount()); root = null;

    // Nothing while loading either.
    apiMock.mockImplementation(() => new Promise(() => {}));
    await mount();
    expect(strip()).toBeNull();
    expect(document.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(document.querySelector('[data-testid="memories-empty"]')).toBeNull();
  });

  it('after an error shows "We couldn\'t load memories" with Try again, which refetches', async () => {
    answer = new Error('429');
    await mount();
    expect(strip()).toBeNull();
    expect(document.querySelector('[data-testid="error-state"]')).not.toBeNull();
    expect(document.body.textContent).toContain("We couldn't load memories");

    answer = { ok: true, memories_off: false, cards: CARDS };
    const calls = apiMock.mock.calls.length;
    const retry = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'))!;
    await act(async () => { retry.click(); });
    await flush();
    expect(apiMock.mock.calls.length).toBe(calls + 1);
    expect(document.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(strip()).not.toBeNull();
  });

  it('a card opens its story', async () => {
    await mount();
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-memory-key="otd:2023-12-09"]')!.click(); });
    await flush();
    expect(document.querySelector('[data-testid="memory-story"]')?.getAttribute('aria-label')).toBe('3 years ago');
  });
});
