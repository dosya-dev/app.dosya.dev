import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { default: FileRequestsPage } = await import('./file-requests');
const { useWorkspace } = await import('@/stores/workspace');
const { ApiError } = await import('@/api/client');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  useWorkspace.setState({ activeId: 'ws_1' });
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  apiMock.mockReset();
});

const REQUEST = {
  id: 'fr_1', title: 'Invoices', url: 'https://x/t', is_revoked: 0, is_password_protected: 0,
  expires_at: null, created_at: 1_700_000_000, created_by_name: 'Ada', upload_count: 0,
  message: null, folder_id: null, folder_name: null, allowed_extensions: null,
  max_file_size_bytes: null, max_files: null,
};

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(label));
const callsTo = (prefix: string) => apiMock.mock.calls.filter(([p]) => String(p).startsWith(prefix)).length;

async function render() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
  await act(async () => {
    root!.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter><FileRequestsPage /></MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

describe('FileRequestsPage: failed loads', () => {
  it('the list shows the error, not "No file requests yet", and Try again refetches', async () => {
    let fail = true;
    apiMock.mockImplementation(async (path: string) => {
      if (path.startsWith('/api/file-requests?')) {
        if (fail) throw new ApiError(500, JSON.stringify({ error: 'Requests are unavailable' }));
        return { ok: true, requests: [REQUEST] };
      }
      return { ok: true };
    });
    await render();
    const list = container!.querySelector('[data-testid="error-state"]');
    expect(list).not.toBeNull();
    expect(container!.textContent).toContain('Requests are unavailable');
    expect(container!.textContent).not.toContain('No file requests yet');

    fail = false;
    const before = callsTo('/api/file-requests?');
    await act(async () => { button('Try again')!.click(); });
    await flush();
    expect(callsTo('/api/file-requests?')).toBe(before + 1);
    expect(container!.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(container!.textContent).toContain('Invoices');
  });

  it('the recipients dialog shows the error, not "No recipients yet", and Try again refetches', async () => {
    let fail = true;
    apiMock.mockImplementation(async (path: string) => {
      if (path.startsWith('/api/file-requests?')) return { ok: true, requests: [REQUEST] };
      if (path.includes('/recipients')) {
        if (fail) throw new ApiError(500, JSON.stringify({ error: 'Recipients are unavailable' }));
        return { ok: true, title: 'Invoices', recipients: [{ id: 'r1', email: 'ada@example.com', sent_at: null, uploaded_at: null }] };
      }
      return { ok: true };
    });
    await render();
    await act(async () => { button('Recipients')!.click(); });
    await flush();
    expect(document.body.textContent).toContain('Recipients are unavailable');
    expect(document.body.textContent).not.toContain('No recipients yet');
    expect(document.querySelector('[role="dialog"] [data-testid="error-state"]')).not.toBeNull();

    fail = false;
    const before = callsTo('/api/file-requests/fr_1/recipients');
    await act(async () => { button('Try again')!.click(); });
    await flush();
    expect(callsTo('/api/file-requests/fr_1/recipients')).toBe(before + 1);
    expect(document.body.textContent).toContain('ada@example.com');
    expect(document.querySelector('[data-testid="error-state"]')).toBeNull();
  });
});
