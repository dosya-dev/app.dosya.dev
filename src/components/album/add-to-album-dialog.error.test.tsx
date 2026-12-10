import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
vi.mock('@/components/file-preview-image', () => ({ FilePreviewImage: () => <span /> }));

const { AddToAlbumDialog } = await import('./add-to-album-dialog');
const { useWorkspace } = await import('@/stores/workspace');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let fail = true;

beforeEach(() => {
  fail = true;
  useWorkspace.setState({ activeId: 'ws_1' });
  apiMock.mockReset();
  apiMock.mockImplementation((p: string) => {
    if (p.startsWith('/api/me/permissions')) return Promise.resolve({ ok: true, user_id: 'u_me', role_id: 'r', permissions: { create_folders: true } });
    if (p.startsWith('/api/albums?')) {
      return fail
        ? Promise.reject(new Error('offline'))
        : Promise.resolve({ ok: true, albums: [{ id: 'alb_1', title: 'Summer', access: 'owner', cover: null, count: 2 }] });
    }
    return Promise.resolve({ ok: true });
  });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  document.body.innerHTML = '';
});

const flush = async () => {
  for (let i = 0; i < 4; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => { for (let j = 0; j < 10; j++) await Promise.resolve(); });
  }
};
const listCalls = () => apiMock.mock.calls.filter((c) => (c[0] as string).startsWith('/api/albums?')).length;

describe('AddToAlbumDialog: a failed load', () => {
  it('shows the error with Try again instead of hiding the album list, and Try again refetches', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
    await act(async () => {
      root!.render(
        <QueryClientProvider client={qc}>
          <AddToAlbumDialog open fileIds={['f1']} onOpenChange={() => {}} onDone={() => {}} />
        </QueryClientProvider>,
      );
    });
    await flush();
    const dialog = document.querySelector('[data-testid="add-to-album-dialog"]')!;
    expect(dialog.querySelector('[data-testid="error-state"]')).not.toBeNull();
    expect(dialog.textContent).not.toContain('Summer');

    fail = false;
    const before = listCalls();
    const retry = [...dialog.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'))!;
    await act(async () => { retry.click(); });
    await flush();
    expect(listCalls()).toBe(before + 1);
    expect(dialog.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(dialog.textContent).toContain('Summer');
  });
});
