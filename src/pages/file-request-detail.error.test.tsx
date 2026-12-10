import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { default: FileRequestDetailPage } = await import('./file-request-detail');
const { ApiError } = await import('@/api/client');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  apiMock.mockReset();
});

const REQUEST = {
  id: 'fr_1', workspace_id: 'ws_1', folder_id: null, folder_name: null, token: 't', url: 'https://x/t',
  title: 'Invoices', message: null, is_revoked: 0, is_password_protected: 0, expires_at: null,
  allowed_extensions: null, max_file_size_bytes: null, max_files: null, upload_count: 0,
  created_at: 1_700_000_000, created_by_name: 'Ada',
};
const NOT_FOUND_COPY = 'does not exist';

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

async function render() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/file-requests/fr_1']}>
          <Routes><Route path="/file-requests/:id" element={<FileRequestDetailPage />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

describe('FileRequestDetailPage: failed load', () => {
  it.each([404, 403])('a %i keeps the not-found copy, with no Try again', async (status) => {
    apiMock.mockRejectedValue(new ApiError(status, JSON.stringify({ error: 'not_found' })));
    await render();
    expect(container!.textContent).toContain(NOT_FOUND_COPY);
    expect(container!.querySelector('[data-testid="error-state"]')).toBeNull();
  });

  it('any other failure shows the error with Try again, not "does not exist", and Try again refetches', async () => {
    apiMock.mockRejectedValueOnce(new ApiError(500, JSON.stringify({ error: 'Something broke on our side' })));
    await render();
    expect(container!.querySelector('[data-testid="error-state"]')).not.toBeNull();
    expect(container!.textContent).toContain('Something broke on our side');
    expect(container!.textContent).not.toContain(NOT_FOUND_COPY);

    apiMock.mockResolvedValue({ ok: true, request: REQUEST, uploads: [], recipients: [] });
    const retry = [...container!.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'))!;
    await act(async () => { retry.click(); });
    await flush();
    expect(apiMock).toHaveBeenCalledTimes(2);
    expect(container!.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(container!.textContent).toContain('Invoices');
  });
});
