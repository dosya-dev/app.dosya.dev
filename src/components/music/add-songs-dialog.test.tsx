import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { AddSongsDialog } = await import('./add-songs-dialog');
const { useWorkspace } = await import('@/stores/workspace');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let root: Root | null = null;
let el: HTMLDivElement | null = null;
beforeEach(() => { useWorkspace.setState({ activeId: 'ws_1' }); apiMock.mockReset(); });
afterEach(() => { if (root) act(() => root!.unmount()); el?.remove(); root = null; el = null; });

async function mount(total: number, shown: number) {
  apiMock.mockResolvedValue({
    ok: true, view: 'songs', total, next_cursor: null, truncated: false,
    items: Array.from({ length: shown }, (_, i) => ({ file_id: `f${i}`, name: `s${i}.mp3`, folder_id: null, extension: 'mp3', size_bytes: 1, created_at: 1 })),
  });
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <AddSongsDialog open listId="l1" existingIds={new Set()} onOpenChange={() => {}} />
      </QueryClientProvider>,
    );
  });
  await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); });
}

describe('AddSongsDialog', () => {
  it('says so when more songs exist than are shown', async () => {
    await mount(450, 200);
    expect(document.body.querySelector('[data-testid="add-songs-truncated"]')?.textContent).toContain('first 200 songs');
  });
  it('shows no hint when everything is shown', async () => {
    await mount(3, 3);
    expect(document.body.querySelector('[data-testid="add-songs-truncated"]')).toBeNull();
  });
});
