import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { FolderPickerDialog } = await import('./folder-picker-dialog');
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
  vi.useRealTimers();
});

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const callsTo = (prefix: string) => apiMock.mock.calls.filter(([p]) => String(p).startsWith(prefix)).length;
const tryAgain = () => [...document.querySelectorAll('[data-testid="error-state"] button')][0] as HTMLButtonElement | undefined;
const body = () => document.body.textContent ?? '';

async function render() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<FolderPickerDialog open onClose={() => {}} workspaceId="ws_1" onSelect={() => {}} />);
  });
  await flush();
}

const ROOTS = { ok: true, folders: [{ id: 'd1', name: 'Projects', parent_id: null, file_count: 1, has_children: 1 }] };

describe('FolderPickerDialog: failed loads', () => {
  it('a failed root level shows the error, not "No folders yet", and Try again refetches', async () => {
    let fail = true;
    apiMock.mockImplementation(async (path: string) => {
      if (path.startsWith('/api/folders/children')) {
        if (fail) throw new ApiError(500, JSON.stringify({ error: 'Folders are unavailable' }));
        return ROOTS;
      }
      return { ok: true };
    });
    await render();
    expect(document.querySelector('[data-testid="error-state"]')).not.toBeNull();
    expect(body()).toContain('Folders are unavailable');
    expect(body()).not.toContain('No folders yet');

    fail = false;
    const before = callsTo('/api/folders/children');
    await act(async () => { tryAgain()!.click(); });
    await flush();
    expect(callsTo('/api/folders/children')).toBe(before + 1);
    expect(document.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(body()).toContain('Projects');
  });

  it('a failed child level shows the error under its folder, and Try again refetches that level', async () => {
    let failChildren = true;
    apiMock.mockImplementation(async (path: string) => {
      if (path.startsWith('/api/folders/children')) {
        if (!path.includes('parent_id=')) return ROOTS;
        if (failChildren) throw new ApiError(500, JSON.stringify({ error: 'Subfolders are unavailable' }));
        return { ok: true, folders: [{ id: 'd2', name: 'Invoices', parent_id: 'd1', file_count: 0, has_children: 0 }] };
      }
      return { ok: true };
    });
    await render();
    const chevron = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Projects'))!.querySelector('svg')!;
    await act(async () => { chevron.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush();
    expect(body()).toContain('Subfolders are unavailable');

    failChildren = false;
    await act(async () => { tryAgain()!.click(); });
    await flush();
    expect(apiMock.mock.calls.filter(([p]) => String(p).includes('parent_id=d1')).length).toBe(2);
    expect(body()).toContain('Invoices');
    expect(document.querySelector('[data-testid="error-state"]')).toBeNull();
  });

  it('a failed search shows the error, not "No folders match", and Try again searches again', async () => {
    let fail = true;
    apiMock.mockImplementation(async (path: string) => {
      if (path.startsWith('/api/folders/children')) return ROOTS;
      if (path.startsWith('/api/folders/search')) {
        if (fail) throw new ApiError(500, JSON.stringify({ error: 'Search is unavailable' }));
        return { ok: true, folders: [{ id: 'd9', name: 'Receipts', file_count: 0, path: 'Projects' }] };
      }
      return { ok: true };
    });
    await render();
    const input = document.querySelector<HTMLInputElement>('input[placeholder="Search folders..."]')!;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(input, 'rec');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush(300);
    expect(body()).toContain('Search is unavailable');
    expect(body()).not.toContain('No folders match');

    fail = false;
    await act(async () => { tryAgain()!.click(); });
    await flush(300);
    expect(callsTo('/api/folders/search')).toBe(2);
    expect(body()).toContain('Receipts');
  });
});
