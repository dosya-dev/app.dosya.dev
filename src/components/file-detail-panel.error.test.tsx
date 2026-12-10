import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { FileDetailPanel } = await import('./file-detail-panel');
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

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const callsTo = (part: string) => apiMock.mock.calls.filter(([p]) => String(p).includes(part)).length;

const FILE = {
  id: 'f1', name: 'Backup.zip', size_bytes: 1024, mime_type: 'application/zip', extension: 'zip',
  region: 'us', created_at: 0, updated_at: 0, current_version: 2, lock_mode: 'none', is_hidden: 0,
  uploaded_by: 'u1', uploader_name: 'Alice', share_count: 1, comment_count: 0, is_synced: 0,
};

const VERSIONS = {
  ok: true, current_version: 2,
  versions: [
    { id: 'v2', version_number: 2, size_bytes: 10, mime_type: 'application/zip', extension: 'zip', uploaded_by: 'u1', created_at: 0, uploader_name: 'Alice' },
    { id: 'v1', version_number: 1, size_bytes: 9, mime_type: 'application/zip', extension: 'zip', uploaded_by: 'u1', created_at: 0, uploader_name: 'Alice' },
  ],
};
const LINKS = {
  ok: true,
  links: [{ id: 'l1', token: 't', url: 'https://dosya.dev/s/abc123', expires_at: null, view_count: 4, is_password_protected: 0, is_revoked: 0 }],
};

async function render() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const noop = () => {};
  await act(async () => {
    root!.render(createElement(FileDetailPanel, {
      file: FILE, onClose: noop, onDownload: noop, onCopy: noop, onDelete: noop,
      onShare: noop, onView: noop, onRefresh: noop,
    }));
  });
  await flush();
}

describe('FileDetailPanel: failed versions and share links', () => {
  it('shows a compact error for each instead of hiding the section, and each Try again refetches its own list', async () => {
    let fail = true;
    apiMock.mockImplementation(async (path: string) => {
      if (path.includes('/versions')) {
        if (fail) throw new ApiError(500, JSON.stringify({ error: 'History is unavailable' }));
        return VERSIONS;
      }
      if (path.endsWith('/share')) {
        if (fail) throw new ApiError(500, JSON.stringify({ error: 'Links are unavailable' }));
        return LINKS;
      }
      throw new Error('unexpected');
    });
    await render();
    const errors = () => [...container!.querySelectorAll('[data-testid="error-state"]')];
    expect(errors().length).toBe(2);
    expect(container!.textContent).toContain('History is unavailable');
    expect(container!.textContent).toContain('Links are unavailable');

    fail = false;
    const v = callsTo('/versions');
    const s = callsTo('/share');
    await act(async () => { (errors()[0].querySelector('button') as HTMLButtonElement).click(); });
    await flush();
    expect(callsTo('/versions')).toBe(v + 1);
    expect(callsTo('/share')).toBe(s);
    expect(container!.textContent).not.toContain('History is unavailable');

    await act(async () => { (errors()[0].querySelector('button') as HTMLButtonElement).click(); });
    await flush();
    expect(callsTo('/share')).toBe(s + 1);
    expect(container!.textContent).toContain('https://dosya.dev/s/abc123');
    expect(errors().length).toBe(0);
  });
});
