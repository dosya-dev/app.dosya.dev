// Add songs and Share: a failed load shows the error state with Try again, never "No songs found"
// or a spinner for ever; the people search waits for the roster before saying "No one found".
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { ApiError } = await import('@/api/client');
const { AddSongsDialog } = await import('./add-songs-dialog');
const { ShareDialog } = await import('./share-dialog');
const { useWorkspace } = await import('@/stores/workspace');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

const list = {
  id: 'l1', created_by: 'u1', kind: 'playlist', title: 'Road trip', description: null, cover_file_id: null, home_folder_id: null,
  artist: null, album_type: null, release_date: null, genre: null, created_at: 1, updated_at: 2, access: 'owner', song_count: 0,
  duration_ms: 0, cover_file_ids: [], member_count: 0, is_shared: false, owner_name: 'Firat',
} as never;

let failing: Record<string, unknown> = {};
let holdRoster = false;
const boom = () => new ApiError(500, JSON.stringify({ ok: false, error: 'Server is having a moment' }));

let root: Root | null = null;
let el: HTMLDivElement | null = null;
beforeEach(() => {
  failing = {}; holdRoster = false;
  useWorkspace.setState({ activeId: 'ws_1' });
  apiMock.mockReset();
  apiMock.mockImplementation((p: unknown) => {
    const path = String(p);
    const hit = Object.keys(failing).find((k) => path.includes(k));
    if (hit) return Promise.reject(failing[hit]);
    if (path.startsWith('/api/music/library')) return Promise.resolve({ ok: true, view: 'songs', items: [{ file_id: 's1', name: 'first.mp3', folder_id: null, extension: 'mp3', size_bytes: 1, created_at: 1 }], next_cursor: null, total: 1 });
    if (path.startsWith('/api/music/lists/l1/members')) return Promise.resolve({ ok: true, members: [] });
    if (path.startsWith('/api/team')) return holdRoster ? new Promise(() => {}) : Promise.resolve({ ok: true, members: [{ user_id: 'u2', name: 'Ada Lovelace', email: 'ada@x.dev' }] });
    return Promise.resolve({ ok: true });
  });
});
afterEach(() => { if (root) act(() => root!.unmount()); el?.remove(); root = null; el = null; });

const flush = async () => {
  for (let i = 0; i < 4; i++) await act(async () => { for (let j = 0; j < 10; j++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); });
};
async function mount(node: ReactNode) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
  await act(async () => { root!.render(<QueryClientProvider client={qc}>{node}</QueryClientProvider>); });
  await flush();
}
const body = () => document.body.textContent ?? '';
const errorState = () => document.body.querySelector('[data-testid="error-state"]');
const calls = (needle: string) => apiMock.mock.calls.filter((c) => String(c[0]).includes(needle)).length;
async function retry() {
  const btn = [...errorState()!.querySelectorAll('button')].find((b) => /try again/i.test(b.textContent ?? ''))!;
  await act(async () => { btn.click(); });
  await flush();
}

describe('AddSongsDialog', () => {
  it('a failed library read shows the error state, not "No songs found", and Try again loads the songs', async () => {
    failing = { '/api/music/library': boom() };
    await mount(<AddSongsDialog open listId="l1" existingIds={new Set()} onOpenChange={() => {}} />);
    expect(errorState()).toBeTruthy();
    expect(body()).not.toContain('No songs found');
    expect(body()).toContain('Server is having a moment');
    const before = calls('/api/music/library');
    failing = {};
    await retry();
    expect(calls('/api/music/library')).toBeGreaterThan(before);
    expect(errorState()).toBeNull();
    expect(body()).toContain('first');
  });
});

describe('ShareDialog', () => {
  it('failed members show the error state (not a spinner for ever) and Try again loads them', async () => {
    failing = { '/api/music/lists/l1/members': boom() };
    await mount(<ShareDialog list={list} open onOpenChange={() => {}} />);
    expect(errorState()).toBeTruthy();
    expect(document.body.querySelector<HTMLButtonElement>('[data-testid="share-done"]')!.disabled).toBe(true);
    // Nobody can be switched on or saved over a list that is not known.
    expect(document.body.querySelector<HTMLButtonElement>('[data-testid="share-everyone-switch"]')!.disabled).toBe(true);
    failing = {};
    await retry();
    expect(errorState()).toBeNull();
    expect(document.body.querySelector<HTMLButtonElement>('[data-testid="share-done"]')!.disabled).toBe(false);
  });

  it('the people search does not say "No one found" while the roster is still loading', async () => {
    holdRoster = true;
    await mount(<ShareDialog list={list} open onOpenChange={() => {}} />);
    const input = document.body.querySelector<HTMLInputElement>('[data-testid="share-invite-input"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'ada');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush();
    expect(body()).not.toContain('No one found');
    expect(document.body.querySelector('[data-testid="share-search-loading"]')).toBeTruthy();
  });
  it('a failed roster shows the error state with Try again; a 403 keeps the member-list note', async () => {
    failing = { '/api/team': boom() };
    await mount(<ShareDialog list={list} open onOpenChange={() => {}} />);
    expect(errorState()).toBeTruthy();
    const before = calls('/api/team');
    failing = {};
    await retry();
    expect(calls('/api/team')).toBeGreaterThan(before);
    expect(errorState()).toBeNull();
  });

  it('a 403 roster keeps the member-list note without a retry', async () => {
    failing = { '/api/team': new ApiError(403, JSON.stringify({ ok: false, error: 'forbidden' })) };
    await mount(<ShareDialog list={list} open onOpenChange={() => {}} />);
    expect(errorState()).toBeNull();
    expect(body()).toMatch(/member list/i);
  });
});
