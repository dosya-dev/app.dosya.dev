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

describe('remote download: a job somebody else started', () => {
  it('is listed, and has no button that only its starter can use', async () => {
    const job = (id: string, mine: boolean, status = 'error') => ({
      id, url: 'https://files.test/a.zip', filename: `${id}.zip`, status, bytes_total: 1, bytes_done: 0,
      folder_id: null, error_code: status === 'error' ? 'network' : null, file_id: null, created_at: 1, mine,
    });
    apiMock.mockImplementation(async (path: string) => path.startsWith('/api/remote-downloads?')
      ? { ok: true, jobs: [job('own', true), job('theirs', false), job('running', false, 'downloading')] } : { ok: true });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root!.render(<MemoryRouter><RemoteDownloadPage /></MemoryRouter>); });
    await flush();
    const buttons = (id: string) => [...container!.querySelectorAll('tr')].find((r) => r.textContent?.includes(`${id}.zip`))!.querySelectorAll('button').length;
    expect([buttons('own'), buttons('theirs'), buttons('running')]).toEqual([2, 0, 0]);
    // One of their own failed: nothing for "Retry all" to do.
    expect(container.textContent).not.toContain('Retry all');
  });
});

describe('remote download: the daily allowance strip', () => {
  async function mount(limit: unknown) {
    apiMock.mockImplementation(async (path: string) => {
      if (path.startsWith('/api/remote-downloads?')) return { ok: true, jobs: [], limit };
      return { ok: true };
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root!.render(<MemoryRouter><RemoteDownloadPage /></MemoryRouter>); });
    await flush();
  }

  it('shows the figure from the list response', async () => {
    await mount({ scope: 'account', used: 312, max: 1000, frees_at: null });
    const strip = container!.querySelector('[data-testid="remote-download-limit"]')!;
    expect(strip).not.toBeNull();
    expect(strip.textContent).toContain('312');
    expect(strip.getAttribute('data-state')).toBe('ok');
  });

  it('disables Fetch once the allowance is used up', async () => {
    await mount({ scope: 'account', used: 1000, max: 1000, frees_at: Math.floor(Date.now() / 1000) + 3600 });
    const textarea = container!.querySelector('textarea')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(textarea, 'https://example.com/a.zip');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const fetchButton = [...container!.querySelectorAll('button')].find((b) => b.textContent?.includes('Fetch file'))!;
    expect(fetchButton.disabled).toBe(true);
    expect(container!.querySelector('[data-state="reached"]')).not.toBeNull();
  });

  it('shows nothing when the server could not read it', async () => {
    await mount(null);
    expect(container!.querySelector('[data-testid="remote-download-limit"]')).toBeNull();
  });
});
