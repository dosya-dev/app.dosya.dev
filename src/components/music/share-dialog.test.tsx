import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
vi.mock('@/lib/toast', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));

const { ShareDialog } = await import('./share-dialog');
const { useWorkspace } = await import('@/stores/workspace');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

const list = {
  id: 'l1', created_by: 'u1', kind: 'playlist', title: 'Road trip', description: null, cover_file_id: null, home_folder_id: null,
  artist: null, album_type: null, release_date: null, genre: null, created_at: 1, updated_at: 2, access: 'owner', song_count: 3,
  duration_ms: 1, cover_file_ids: [], member_count: 1, is_shared: true, owner_name: 'Firat',
} as never;
const roster = [
  { user_id: 'u1', name: 'Firat Kaya', email: 'f@x.io', avatar_url: null, is_you: true },
  { user_id: 'u2', name: 'Ada Lovelace', email: 'ada@x.io', avatar_url: null },
  { user_id: 'u3', name: 'Grace Hopper', email: 'grace@x.io', avatar_url: null },
];

let members: unknown[] = [];
let rosterDenied = false;
let rosterAll: unknown[] | null = null;
let root: Root | null = null;
let el: HTMLDivElement | null = null;
const onOpenChange = vi.fn();
const puts = () => apiMock.mock.calls.filter((c) => (c[1] as { method?: string } | undefined)?.method === 'PUT');

beforeEach(() => {
  members = [{ principal_type: 'user', principal_id: 'u2', role: 'viewer' }];
  rosterDenied = false;
  rosterAll = null;
  onOpenChange.mockReset();
  useWorkspace.setState({ activeId: 'ws_1' });
  apiMock.mockReset();
  apiMock.mockImplementation((p: unknown, init?: { method?: string }) => {
    const path = String(p);
    if (path.startsWith('/api/music/lists/l1/members')) return Promise.resolve({ ok: true, members: init?.method === 'PUT' ? [] : members });
    if (path.startsWith('/api/team')) return rosterDenied ? Promise.reject(new Error('403')) : Promise.resolve({ ok: true, members: rosterAll ?? roster });
    return Promise.resolve({ ok: true });
  });
});
afterEach(() => { if (root) act(() => root!.unmount()); el?.remove(); root = null; el = null; });

const flush = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function mount() {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ShareDialog list={list} open onOpenChange={onOpenChange} />
      </QueryClientProvider>,
    );
  });
  await flush();
}
const q = <T extends Element>(s: string) => document.body.querySelector<T>(s);
const change = async (sel: HTMLSelectElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sel, value);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
};
const click = async (e: Element | null) => { await act(async () => { (e as HTMLElement).click(); }); await flush(); };

describe('ShareDialog', () => {
  it('role change and workspace switch produce one setMembers call with the full member list', async () => {
    await mount();
    expect(q('[data-testid="share-dialog"]')!.textContent).toContain('Ada Lovelace');
    await change(q<HTMLSelectElement>('[data-person="u2"] select')!, 'editor');
    await click(q('[data-testid="share-everyone-switch"]'));
    await change(q<HTMLSelectElement>('[data-testid="share-everyone-role"]')!, 'contributor');
    expect(puts()).toHaveLength(0);
    await click(q('[data-testid="share-done"]'));
    expect(puts()).toHaveLength(1);
    const body = JSON.parse((puts()[0][1] as { body: string }).body);
    expect(body.workspace_id).toBe('ws_1');
    expect(body.members).toEqual([
      { principal_type: 'workspace', principal_id: 'ws_1', role: 'contributor' },
      { principal_type: 'user', principal_id: 'u2', role: 'editor' },
    ]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('Remove drops the person and an invited person joins as a listener', async () => {
    await mount();
    await change(q<HTMLSelectElement>('[data-person="u2"] select')!, 'remove');
    const input = q<HTMLInputElement>('[data-testid="share-invite-input"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'grace');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // The owner never shows up as someone to invite.
    expect(q('[data-invite="u1"]')).toBeNull();
    await click(q('[data-invite="u3"]'));
    await click(q('[data-testid="share-done"]'));
    const body = JSON.parse((puts()[0][1] as { body: string }).body);
    expect(body.members).toEqual([{ principal_type: 'user', principal_id: 'u3', role: 'viewer' }]);
  });

  it('keeps stored members when the roster is not readable', async () => {
    rosterDenied = true;
    await mount();
    await click(q('[data-testid="share-done"]'));
    const body = JSON.parse((puts()[0][1] as { body: string }).body);
    expect(body.members).toEqual([{ principal_type: 'user', principal_id: 'u2', role: 'viewer' }]);
  });

  it('explains when the 100-member cap is reached and stops inviting', async () => {
    members = Array.from({ length: 100 }, (_, i) => ({ principal_type: 'user', principal_id: `x${i}`, role: 'viewer' }));
    rosterAll = Array.from({ length: 100 }, (_, i) => ({ user_id: `x${i}`, name: `Person ${i}`, email: `p${i}@x.io`, avatar_url: null }));
    await mount();
    expect(q('[data-testid="share-full"]')!.textContent).toContain('100');
    expect(q<HTMLInputElement>('[data-testid="share-invite-input"]')!.disabled).toBe(true);
    await change(q<HTMLSelectElement>('[data-person="x0"] select')!, 'remove');
    expect(q('[data-testid="share-full"]')).toBeNull();
    expect(q<HTMLInputElement>('[data-testid="share-invite-input"]')!.disabled).toBe(false);
  });

  it('says that songs stay in Files', async () => {
    await mount();
    expect(q('[data-testid="share-dialog"]')!.textContent).toContain('Songs stay where they are in Files. A list only points to them.');
  });
});
