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

const { default: SupportTicketPage } = await import('./support-ticket');

const NOW = Math.floor(Date.now() / 1000);
const TICKET = {
  ok: true,
  ticket: { id: 't1', workspace_id: null, subject: 'Upload stuck', category: 'bug', status: 'open', created_at: NOW, updated_at: NOW, last_message_at: NOW, closed_at: null, closed_by: null },
  messages: [{ id: 'msg1', author_type: 'user', author_name: 'Me', body: 'It hangs at 99%', created_at: NOW, attachments: [] }],
};
const NOT_FOUND_COPY = 'This ticket does not exist or you do not have access to it.';

function table(ticket: unknown) {
  routes = [
    ['/api/me', { ok: true, user: { id: 'u1', name: 'Me', avatar_url: null } }],
    ['/api/support/tickets/t1', ticket],
  ];
}
const show = () => render(<SupportTicketPage />, { path: '/support/:id', url: '/support/t1' });

describe('support ticket: a failed load', () => {
  it('a 500 shows the error with Try again, not "does not exist", and Try again reloads', async () => {
    table(serverError());
    await show();
    expect(errorStates().length).toBe(1);
    expect(container!.textContent).toContain('Database is busy');
    expect(container!.textContent).not.toContain(NOT_FOUND_COPY);

    table(TICKET);
    await act(async () => { tryAgainButtons()[0].click(); });
    await flush(); await flush();
    expect(calls('/api/support/tickets/t1')).toBe(2);
    expect(errorStates().length).toBe(0);
    expect(container!.textContent).toContain('It hangs at 99%');
  });

  it('a 404 keeps the not-found copy, with no retry', async () => {
    table(new ApiError(404, JSON.stringify({ ok: false, error: 'Ticket not found' })));
    await show();
    expect(container!.textContent).toContain(NOT_FOUND_COPY);
    expect(errorStates().length).toBe(0);
    expect(tryAgainButtons().length).toBe(0);
  });

  it('a 403 keeps the not-found copy too', async () => {
    table(new ApiError(403, JSON.stringify({ ok: false, error: 'Forbidden' })));
    await show();
    expect(container!.textContent).toContain(NOT_FOUND_COPY);
    expect(errorStates().length).toBe(0);
  });
});
