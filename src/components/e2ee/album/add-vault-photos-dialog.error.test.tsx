import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';

// The Space's photo index, from a read this file can make fail.
const readIndex = vi.fn();
vi.mock('@/lib/vault-album/use-vault-album', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/vault-album/use-vault-album')>();
  return { ...actual, useVaultIndex: () => useQuery({ queryKey: ['vault-index-test'], queryFn: () => readIndex() }) };
});

const { AddVaultPhotosDialog } = await import('./add-vault-photos-dialog');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  document.body.innerHTML = '';
  readIndex.mockReset();
});

const flush = async () => {
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};

describe('AddVaultPhotosDialog: a failed load', () => {
  it('shows the error with Try again, not "no photos", and Try again reads the index again', async () => {
    readIndex.mockRejectedValueOnce(new Error('decrypt failed'));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
    await act(async () => {
      root!.render(
        <QueryClientProvider client={qc}>
          <AddVaultPhotosDialog open onOpenChange={() => {}} existing={new Set()} onAdd={() => {}} />
        </QueryClientProvider>,
      );
    });
    await flush();
    expect(document.querySelector('[data-testid="error-state"]')!.textContent).toContain("We couldn't load the photos");
    expect(document.body.textContent).not.toContain('No photos in this Space yet');

    readIndex.mockResolvedValueOnce([]);
    const retry = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'))!;
    await act(async () => { retry.click(); });
    await flush();
    expect(readIndex).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(document.body.textContent).toContain('No photos in this Space yet');
  });
});
