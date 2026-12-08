import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
const toastError = vi.fn();
vi.mock('@/lib/toast', () => ({ toast: { error: (...a: unknown[]) => toastError(...a), success: vi.fn(), info: vi.fn() } }));

const { CreatePlaylistDialog } = await import('./create-playlist-dialog');
const { useWorkspace } = await import('@/stores/workspace');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let root: Root | null = null;
let el: HTMLDivElement | null = null;
beforeEach(() => { useWorkspace.setState({ activeId: 'ws_1' }); apiMock.mockReset(); toastError.mockReset(); });
afterEach(() => { if (root) act(() => root!.unmount()); el?.remove(); root = null; el = null; });

const flush = async () => { await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); }); };

describe('CreatePlaylistDialog', () => {
  it('opens the list and toasts when a later batch of songs failed (PartialCreateError)', async () => {
    const made = { id: 'new1', title: 'Big one' };
    apiMock.mockImplementation((p: unknown) => {
      if (String(p) === '/api/music/lists') return Promise.resolve({ ok: true, list: made });
      return Promise.reject(new Error('boom'));
    });
    const onCreated = vi.fn();
    const onOpenChange = vi.fn();
    el = document.createElement('div');
    document.body.appendChild(el);
    root = createRoot(el);
    const ids = Array.from({ length: 501 }, (_, i) => `f${i}`);
    await act(async () => {
      root!.render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
          <CreatePlaylistDialog open onOpenChange={onOpenChange} onCreated={onCreated} fileIds={ids} />
        </QueryClientProvider>,
      );
    });
    const input = document.body.querySelector<HTMLInputElement>('#playlist-title')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Big one');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { document.body.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await flush();
    expect(onCreated).toHaveBeenCalledWith(made);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(String(toastError.mock.calls[0][0])).toContain('some songs weren’t added');
  });
});
