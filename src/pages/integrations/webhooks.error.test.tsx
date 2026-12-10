import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  api: (...args: unknown[]) => apiMock(...args),
}));
vi.mock('@/stores/workspace', () => ({ useWorkspace: (sel: (s: { activeId: string }) => unknown) => sel({ activeId: 'ws_1' }) }));
const toastError = vi.fn();
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: (...a: unknown[]) => toastError(...a), info: vi.fn() } }));

const { ApiError } = await import('@/api/client');
const { default: WebhooksPage } = await import('./webhooks');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const buttonWith = (text: string) => [...container!.querySelectorAll('button')].find((b) => b.textContent?.includes(text));
const errorState = () => container!.querySelector('[data-testid="error-state"]');
const boom = () => new ApiError(500, JSON.stringify({ ok: false, error: 'Service temporarily unavailable' }));

const ENDPOINT = {
  id: 'wh_1', url: 'https://example.com/hook', events: ['file.uploaded'], description: null,
  active: 1, consecutive_failures: 0, disabled_at: null, created_at: 1_760_000_000,
};

async function render() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<MemoryRouter><WebhooksPage /></MemoryRouter>); });
  await flush();
}

beforeEach(() => { apiMock.mockReset(); toastError.mockReset(); });
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
});

describe('webhooks: failed loads', () => {
  it('endpoints: shows the error, not "No webhook endpoints yet", and Try again refetches', async () => {
    let fail = true;
    apiMock.mockImplementation(async (path: string) => {
      if (path.startsWith('/api/webhooks?')) { if (fail) throw boom(); return { ok: true, webhooks: [ENDPOINT] }; }
      return { ok: true };
    });
    await render();
    expect(errorState()).not.toBeNull();
    expect(container!.textContent).toContain('Failed to load webhooks');
    expect(container!.textContent).toContain('Service temporarily unavailable');
    expect(container!.textContent).not.toContain('No webhook endpoints yet');

    fail = false;
    await act(async () => { buttonWith('Try again')!.click(); });
    await flush();
    expect(apiMock.mock.calls.filter(([p]) => String(p).startsWith('/api/webhooks?'))).toHaveLength(2);
    expect(errorState()).toBeNull();
    expect(container!.textContent).toContain('https://example.com/hook');
  });

  it('deliveries: shows the error, not "No deliveries yet", and Try again refetches', async () => {
    let fail = true;
    apiMock.mockImplementation(async (path: string) => {
      if (path.startsWith('/api/webhooks?')) return { ok: true, webhooks: [ENDPOINT] };
      if (path.includes('/deliveries')) {
        if (fail) throw boom();
        return { ok: true, deliveries: [], pagination: { page: 1, per_page: 10, total: 0, total_pages: 0 } };
      }
      return { ok: true };
    });
    await render();
    await act(async () => { buttonWith('Deliveries')!.click(); });
    await flush();
    expect(errorState()).not.toBeNull();
    expect(container!.textContent).toContain('Failed to load deliveries');
    expect(container!.textContent).not.toContain('No deliveries yet');

    fail = false;
    await act(async () => { buttonWith('Try again')!.click(); });
    await flush();
    expect(apiMock.mock.calls.filter(([p]) => String(p).includes('/deliveries'))).toHaveLength(2);
    expect(errorState()).toBeNull();
    expect(container!.textContent).toContain('No deliveries yet');
  });
});
