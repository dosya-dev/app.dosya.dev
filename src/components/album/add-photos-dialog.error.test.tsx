import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { AddPhotosDialog } = await import('./add-photos-dialog');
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
    if (p.startsWith('/api/library')) {
      return fail ? Promise.reject(new Error('offline')) : Promise.resolve({ ok: true, months: [], next_cursor: null, total: 0, counts: {} });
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
const libraryCalls = () => apiMock.mock.calls.filter((c) => (c[0] as string).startsWith('/api/library')).length;

describe('AddPhotosDialog: a failed load', () => {
  it('shows the error with Try again, not "No photos yet", and Try again refetches', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
    await act(async () => {
      root!.render(
        <QueryClientProvider client={qc}>
          <AddPhotosDialog open albumId="alb_1" albumTitle="Summer" onOpenChange={() => {}} />
        </QueryClientProvider>,
      );
    });
    await flush();
    expect(document.querySelector('[data-testid="error-state"]')).not.toBeNull();
    expect(document.body.textContent).toContain('Your library could not be loaded.');
    expect(document.body.textContent).not.toContain('No photos yet');

    fail = false;
    const before = libraryCalls();
    const retry = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'))!;
    await act(async () => { retry.click(); });
    await flush();
    expect(libraryCalls()).toBe(before + 1);
    expect(document.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(document.body.textContent).toContain('No photos yet');
  });
});
