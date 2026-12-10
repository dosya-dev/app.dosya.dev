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

const { FamilyCard } = await import('./family-card');

const FAMILY = {
  ok: true, role: 'payer', limit: 5, eligible: true, ineligible_reason: null,
  pool: { used_bytes: 1, limit_bytes: 2, used_label: '300 GB', limit_label: '1 TB' }, plan: { id: 'pro', name: 'Pro' }, payer: null,
  members: [{ id: 'a', email: 'a@x.test', name: 'Ada', status: 'active', joined_at: 1, expires_at: null }],
};

describe('family card: a failed load', () => {
  it('shows the error with the reason and Try again, which reloads', async () => {
    routes = [['/api/family', serverError()]];
    await render(<FamilyCard />);
    expect(errorStates().length).toBe(1);
    expect(container!.textContent).toContain('Could not load family plan');
    expect(container!.textContent).toContain('Database is busy');

    routes = [['/api/family', FAMILY]];
    await act(async () => { tryAgainButtons()[0].click(); });
    await flush(); await flush();
    expect(calls('/api/family')).toBe(2);
    expect(errorStates().length).toBe(0);
    expect(container!.textContent).toContain('Ada');
  });
});
