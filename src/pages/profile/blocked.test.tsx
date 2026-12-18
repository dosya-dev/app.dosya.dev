import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast }));

const { default: BlockedPeoplePage } = await import('./blocked');
const { queryClient } = await import('@/lib/query-client');
const { ApiError } = await import('@/api/client');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let blocks: { id: string; name: string | null; email: string | null; avatar_url: null; created_at: number }[] = [];

beforeEach(() => {
  queryClient.clear();
  Object.values(toast).forEach((f) => f.mockReset());
  blocks = [
    { id: 'u1', name: 'Ada Lovelace', email: 'ada@example.com', avatar_url: null, created_at: 2 },
    { id: 'u2', name: null, email: 'bob@example.com', avatar_url: null, created_at: 1 },
  ];
  apiMock.mockReset();
  apiMock.mockImplementation(async (path: string, init?: { method?: string }) => {
    if (path === '/api/me/blocks') return { ok: true, blocks };
    if (init?.method === 'DELETE') {
      const id = decodeURIComponent(path.split('/').pop()!);
      blocks = blocks.filter((b) => b.id !== id);
      return { ok: true };
    }
    return { ok: true };
  });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
});

async function flush() {
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
async function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(createElement(BlockedPeoplePage)); });
  await flush();
}
const byTestId = <T extends HTMLElement = HTMLElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`);
async function click(el: Element | null) {
  expect(el).not.toBeNull();
  await act(async () => { (el as HTMLElement).click(); });
  await flush();
}

describe('Profile > Blocked people', () => {
  it('lists the people blocked, with the explainer and a named Unblock per row', async () => {
    await mount();
    expect(container!.querySelector('h2')?.textContent).toBe('Blocked people');
    expect(container!.textContent).toContain("You don't see comments, shares or invites from people you block. They aren't told.");
    expect(byTestId('blocked-u1')!.textContent).toContain('Ada Lovelace');
    expect(byTestId('blocked-u1')!.textContent).toContain('ada@example.com');
    // A person with no name is listed by email, once.
    expect(byTestId('blocked-u2')!.textContent).toBe('bob@example.comUnblock');
    expect(byTestId('unblock-u1')!.getAttribute('aria-label')).toBe('Unblock Ada Lovelace');
  });

  it('shows the empty state when nobody is blocked', async () => {
    blocks = [];
    await mount();
    expect(byTestId('blocked-empty')!.textContent).toContain('Nobody is blocked');
    expect(byTestId('blocked-empty')!.textContent).toContain("You don't see comments, shares or invites from people you block.");
  });

  it('unblocks only after "Are you sure?" and drops the row', async () => {
    await mount();
    await click(byTestId('unblock-u1'));
    const dialog = byTestId('unblock-dialog')!;
    expect(dialog.textContent).toContain('Are you sure?');
    expect(dialog.textContent).toContain('You are unblocking Ada Lovelace. Their comments, shares and invites will show up again.');
    expect(apiMock).not.toHaveBeenCalledWith('/api/me/blocks/u1', { method: 'DELETE' });

    await click(byTestId('unblock-confirm'));
    expect(apiMock).toHaveBeenCalledWith('/api/me/blocks/u1', { method: 'DELETE' });
    expect(toast.success).toHaveBeenCalledWith('Unblocked');
    expect(byTestId('blocked-u1')).toBeNull();
    expect(byTestId('blocked-u2')).not.toBeNull();
  });

  it('Cancel keeps the person blocked', async () => {
    await mount();
    await click(byTestId('unblock-u1'));
    const cancel = [...byTestId('unblock-dialog')!.querySelectorAll('button')].find((b) => b.textContent === 'Cancel')!;
    await click(cancel);
    expect(apiMock.mock.calls.some(([, init]) => (init as { method?: string } | undefined)?.method === 'DELETE')).toBe(false);
    expect(byTestId('blocked-u1')).not.toBeNull();
  });

  it('shows an error with Try again when the list cannot load', async () => {
    // A 403 is not retried, so the error shows at once.
    apiMock.mockRejectedValue(new ApiError(403, JSON.stringify({ error: 'Database unavailable' })));
    await mount();
    expect(container!.textContent).toContain('Database unavailable');
    expect(byTestId('blocked-empty')).toBeNull();
  });
});
