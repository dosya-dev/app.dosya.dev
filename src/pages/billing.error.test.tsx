import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Routes the mocked api(): first path prefix that matches wins. A value that is
// an Error is thrown, anything else is resolved.
let routes: [string, unknown][] = [];
const apiMock = vi.fn(async (path: string) => {
  const hit = routes.find(([prefix]) => path.startsWith(prefix));
  if (!hit) throw new Error(`unmocked ${path}`);
  if (hit[1] instanceof Error) throw hit[1];
  return hit[1];
});
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, API_BASE: '', api: (path: string) => apiMock(path) };
});
const { ApiError } = await import('@/api/client');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  routes = [];
  apiMock.mockClear();
});

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const tryAgainButtons = () => [...container!.querySelectorAll('button')].filter((b) => b.textContent?.includes('Try again'));
const errorStates = () => container!.querySelectorAll('[data-testid="error-state"]');
const calls = (prefix: string) => apiMock.mock.calls.filter(([p]) => p.startsWith(prefix)).length;

async function render(node: React.ReactNode, { path = '/', url = '/' }: { path?: string; url?: string } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[url]}><Routes><Route path={path} element={node} /></Routes></MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush(); await flush();
}
const serverError = () => new ApiError(500, JSON.stringify({ ok: false, error: 'Database is busy' }));

vi.mock('@/components/billing/plan-chooser', () => ({ PlanChooser: () => <div>PlanChooser</div> }));
vi.mock('@/components/billing/cancel-dialog', () => ({ CancelSubscriptionDialog: () => null }));

const { default: BillingPage } = await import('./billing');

const GB = 1024 ** 3;
const STATUS = {
  ok: true,
  plan: { id: 'free', name: 'Free', storage_bytes: 5 * GB, storage_label: '5 GB', price_monthly: 0, price_yearly: null },
  usage: { used_bytes: GB, used_label: '1 GB', limit_bytes: 5 * GB, limit_label: '5 GB', pct: 20 },
  subscription: { status: null, current_period_end: null, has_subscription: false, cancel_at_period_end: false, grace_period_end: null },
  currency: 'usd', interval: 'month', items: [], referral_bonus_bytes: 0, license_grants: [], invoices: [],
};
const FAMILY = { ok: true, role: 'none', limit: 5, eligible: false, ineligible_reason: 'free_plan', pool: { used_bytes: 0, limit_bytes: 1, used_label: '0 B', limit_label: '5 GB' }, plan: { id: 'free', name: 'Free' }, payer: null, members: [] };

function table(status: unknown) {
  routes = [['/api/billing/status', status], ['/api/family', FAMILY], ['/', { ok: true }]];
}

describe('billing: a failed load', () => {
  it('shows the error with the reason and Try again, which reloads', async () => {
    table(serverError());
    await render(<BillingPage />, { url: '/billing', path: '/billing' });
    expect(errorStates().length).toBe(1);
    expect(container!.textContent).toContain('Database is busy');

    table(STATUS);
    await act(async () => { tryAgainButtons()[0].click(); });
    await flush(); await flush();
    expect(calls('/api/billing/status')).toBe(2);
    expect(errorStates().length).toBe(0);
    expect(container!.textContent).toContain('No invoices yet');
  });
});

describe('billing: the invoice list could not be read', () => {
  it('shows an error with Try again instead of "No invoices yet", and Try again reloads', async () => {
    table({ ...STATUS, invoices: [], invoices_error: true });
    await render(<BillingPage />, { url: '/billing', path: '/billing' });
    expect(errorStates().length).toBe(1);
    expect(container!.textContent).not.toContain('No invoices yet');

    table(STATUS);
    await act(async () => { tryAgainButtons()[0].click(); });
    await flush(); await flush();
    expect(calls('/api/billing/status')).toBe(2);
    expect(errorStates().length).toBe(0);
    expect(container!.textContent).toContain('No invoices yet');
  });
});
