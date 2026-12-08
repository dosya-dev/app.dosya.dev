import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { ChangeLayoutDialog } = await import('./change-layout-dialog');
const { useWorkspace } = await import('@/stores/workspace');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const album = (over: Record<string, unknown> = {}) => ({
  id: 'alb_1', created_by: 'u_me', title: 'Aegean', description: null, cover_file_id: null, home_folder_id: 'fo_1',
  kind: 'manual', layout: 'story', sort_mode: 'taken_desc', created_at: 1, updated_at: 1, ...over,
}) as never;

let root: Root | null = null;
let container: HTMLDivElement | null = null;
beforeEach(() => {
  useWorkspace.setState({ activeId: 'ws_1' });
  apiMock.mockReset();
  apiMock.mockResolvedValue({ ok: true, album: { id: 'alb_1' } });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  document.body.innerHTML = '';
  root = null; container = null;
});

async function mount(a: unknown, onOpenChange = vi.fn()) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(<QueryClientProvider client={qc}><ChangeLayoutDialog open onOpenChange={onOpenChange} album={a as never} /></QueryClientProvider>);
  });
  return onOpenChange;
}
const radios = () => [...document.body.querySelectorAll<HTMLElement>('[role="radio"]')];
const flush = () => act(async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); });

describe('ChangeLayoutDialog', () => {
  it('opens on the album’s current layout and Save PATCHes only the layout', async () => {
    const onOpenChange = await mount(album());
    expect(document.body.textContent).toContain('Change how this album looks');
    expect(radios().map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true', 'false']);
    await act(async () => { radios()[3].click(); });
    const save = [...document.body.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Save')!;
    await act(async () => { save.click(); });
    await flush();
    const call = apiMock.mock.calls.find((c) => (c[1] as RequestInit)?.method === 'PATCH')!;
    expect(call[0]).toBe('/api/albums/alb_1');
    expect(JSON.parse((call[1] as RequestInit).body as string)).toEqual({ workspace_id: 'ws_1', layout: 'board' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('treats a row without layout as Gallery and does not PATCH when nothing changed', async () => {
    const onOpenChange = await mount(album({ layout: undefined }));
    expect(radios()[0].getAttribute('aria-checked')).toBe('true');
    const save = [...document.body.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Save')!;
    await act(async () => { save.click(); });
    await flush();
    expect(apiMock.mock.calls.some((c) => (c[1] as RequestInit)?.method === 'PATCH')).toBe(false);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
