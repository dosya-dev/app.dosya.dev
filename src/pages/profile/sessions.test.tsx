// The Sessions page shows who is signed in now. Its list is read on arrival and
// again after the other devices were signed out.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const h = vi.hoisted(() => ({
  req: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock('@/api/req', () => ({ req: h.req }));
vi.mock('@/lib/toast', () => ({ toast: h.toast }));

const { default: SessionsPage } = await import('./sessions');

const DOWN = { ok: false, error: 'Service temporarily unavailable' };
const HERE = { id: 's1', device: 'My laptop', kind: 'desktop', browser: 'Chrome', meta: 'Sydney', is_current: true, created_at: 1 };
const ELSEWHERE = { ...HERE, id: 's2', device: 'Lost phone', kind: 'mobile', is_current: false };

let list: unknown;
let revoked: unknown;
let root: Root | null = null;
let container: HTMLDivElement;

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  list = { ok: true, sessions: [HERE, ELSEWHERE] };
  revoked = { ok: true };
  for (const f of Object.values(h.toast)) f.mockReset();
  h.req.mockReset();
  h.req.mockImplementation(async (_path: string, init?: RequestInit) => (init?.method === 'DELETE' ? revoked : list));
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
});

const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<SessionsPage />); });
  await flush();
}
const page = () => container.textContent ?? '';
const click = async (text: string) => {
  await act(async () => { [...container.querySelectorAll('button')].find((b) => b.textContent?.includes(text))!.click(); });
  await flush();
};

describe('Signing out the other devices', () => {
  it('shows what the server has afterwards', async () => {
    await mount();
    expect(page()).toContain('Lost phone');
    list = { ok: true, sessions: [HERE] };
    await click('Revoke all other sessions');
    expect(h.toast.success).toHaveBeenCalledTimes(1);
    expect(page()).toContain('My laptop');
    expect(page()).not.toContain('Lost phone');
  });

  it('never goes on listing them as signed in when the list cannot be read again', async () => {
    await mount();
    list = DOWN;
    await click('Revoke all other sessions');
    expect(h.toast.success).toHaveBeenCalledTimes(1);
    expect(page()).not.toContain('Lost phone');
    expect(page()).toContain('Service temporarily unavailable');

    list = { ok: true, sessions: [HERE] };
    await click('Try again');
    expect(page()).toContain('My laptop');
    expect(page()).not.toContain('Service temporarily unavailable');
  });

  it('says so when it fails, and keeps the list', async () => {
    await mount();
    revoked = DOWN;
    await click('Revoke all other sessions');
    expect(h.toast.success).not.toHaveBeenCalled();
    expect(h.toast.error).toHaveBeenCalledWith(expect.any(String), 'Service temporarily unavailable');
    expect(page()).toContain('Lost phone');
  });
});
