import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  api: (...args: unknown[]) => apiMock(...args),
}));
vi.mock('@/stores/workspace', () => ({ useWorkspace: (sel: (s: { activeId: string }) => unknown) => sel({ activeId: 'ws_1' }) }));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/components/folder-picker-dialog', () => ({ FolderPickerDialog: () => null }));

const { default: RemoteDownloadPage } = await import('./remote-download');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

beforeEach(() => { apiMock.mockReset(); });
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
});

describe('remote download: a failed jobs load', () => {
  it('shows the error, not "No remote downloads yet", and Try again refetches', async () => {
    let fail = true;
    apiMock.mockImplementation(async (path: string) => {
      if (path.startsWith('/api/remote-downloads?')) { if (fail) throw new Error('offline'); return { ok: true, jobs: [] }; }
      return { ok: true };
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root!.render(<MemoryRouter><RemoteDownloadPage /></MemoryRouter>); });
    await flush();
    expect(container.querySelector('[data-testid="error-state"]')).not.toBeNull();
    expect(container.textContent).not.toContain('No remote downloads yet');

    fail = false;
    const retry = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'))!;
    await act(async () => { retry.click(); });
    await flush();
    expect(apiMock.mock.calls.filter(([p]) => String(p).startsWith('/api/remote-downloads?'))).toHaveLength(2);
    expect(container.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(container.textContent).toContain('No remote downloads yet');
  });
});
