import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { EditableFileRequest } from './file-request-edit-dialog';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { FileRequestEditDialog } = await import('./file-request-edit-dialog');
const { ApiError } = await import('@/api/client');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const onClose = vi.fn();
const onSaved = vi.fn();

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  vi.clearAllMocks();
});

const REQUEST: EditableFileRequest = {
  id: 'fr_1', title: 'Invoices', message: null, expires_at: null, is_password_protected: 0,
  folder_id: null, folder_name: null, allowed_extensions: null, max_file_size_bytes: null, max_files: null,
};

async function open(over: Partial<EditableFileRequest> = {}) {
  apiMock.mockResolvedValue({ ok: true });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<FileRequestEditDialog request={{ ...REQUEST, ...over }} workspaceId="ws_1" onClose={onClose} onSaved={onSaved} />);
  });
}

const button = (label: string) => {
  const el = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
  expect(el, label).toBeTruthy();
  return el!;
};
const press = (label: string) => act(async () => { button(label).click(); await Promise.resolve(); });
const save = () => press('Save changes');
const field = (label: string) => {
  const el = [...document.querySelectorAll('label')].find((l) => l.textContent === label)?.control;
  expect(el, label).toBeTruthy();
  return el as HTMLInputElement;
};
const type = (el: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
});
/** Text in a number field: its value reads "", and only `validity` tells. */
const typeText = async (el: HTMLInputElement) => {
  await type(el, '');
  Object.defineProperty(el, 'validity', { configurable: true, value: { badInput: true, valid: false } });
  return vi.spyOn(el, 'reportValidity').mockReturnValue(false);
};
const alert = () => document.querySelector('[role="alert"]')?.textContent;
/** What was sent, or null while nothing was. */
const saved = () => {
  if (!apiMock.mock.calls.length) return null;
  expect(apiMock).toHaveBeenCalledOnce();
  expect(apiMock.mock.calls[0][0]).toBe('/api/file-requests/fr_1');
  return JSON.parse((apiMock.mock.calls[0][1] as RequestInit).body as string) as Record<string, unknown>;
};

// Left out of the request instead, a setting that cannot be used would leave
// the page as it was, or open it further, and nothing would say so.
describe('FileRequestEditDialog settings it cannot use', () => {
  it.each([
    ['an open page', 0, '   '],
    ['a page with a password', 1, ' '.repeat(8)],
  ])('saves nothing with only spaces typed as the password of %s', async (_what, isProtected, typed) => {
    await open({ is_password_protected: isProtected });
    await type(field('Title (optional)'), 'Receipts');
    await type(field('Password'), typed);
    button('Save changes').focus();
    await save();
    expect(saved()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(alert()).toBe('Password must be at least 8 characters.');
    expect(field('Password').value).toBe(typed);
    expect(field('Password').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(field('Password'));

    await type(field('Password'), 'correct horse');
    expect(alert()).toBeUndefined();
    await save();
    expect(saved()).toEqual({ title: 'Receipts', password: 'correct horse' });
  });

  it('does not close as if there was nothing to save', async () => {
    await open();
    await type(field('Password'), '  ');
    await save();
    expect(onClose).not.toHaveBeenCalled();
    expect(alert()).toBe('Password must be at least 8 characters.');
  });

  it('takes the password off only through its own switch', async () => {
    await open({ is_password_protected: 1 });
    await type(field('Password'), '  ');
    await act(async () => { field('Remove password').click(); });
    await save();
    expect(saved()).toEqual({ password: '' });
  });

  it.each([
    ['Max file size (MB)', { max_file_size_bytes: 5 * 1024 * 1024 }],
    ['Max files', { max_files: 5 }],
  ])('does not take the limit off when "%s" holds something that is not a number', async (label, limit) => {
    await open(limit);
    const el = field(label);
    const shown = await typeText(el);
    await save();
    expect(saved()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(el);
    expect(shown).toHaveBeenCalled();
  });

  it('finds it in a section that was folded away again, and opens the section', async () => {
    await open();
    await press('Advanced options');
    const el = field('Max files');
    await typeText(el);
    await press('Advanced options');
    expect(button('Advanced options').getAttribute('aria-expanded')).toBe('false');
    await save();
    expect(saved()).toBeNull();
    expect(button('Advanced options').getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(el);
  });

  it.each(['0', '-2', '1.5'])('saves nothing for %s files', async (typed) => {
    await open({ max_files: 5 });
    await type(field('Max files'), typed);
    await save();
    expect(saved()).toBeNull();
    expect(document.activeElement).toBe(field('Max files'));
  });

  // The server takes 0 for "no limit", the opposite of what it looks like.
  it.each([['0', 5], ['-1', 5], ['0', null]])('saves nothing for a size of %s MB (was %s)', async (typed, was) => {
    await open({ max_file_size_bytes: was && was * 1024 * 1024 });
    await type(field('Max file size (MB)'), typed);
    await save();
    expect(saved()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field('Max file size (MB)'));
  });

  it('shows what the server said about a change it refused', async () => {
    await open({ is_password_protected: 1 });
    apiMock.mockRejectedValue(new ApiError(400, JSON.stringify({ ok: false, error: 'This workspace requires a password on all share links' })));
    await act(async () => { field('Remove password').click(); });
    await save();
    expect(alert()).toBe('This workspace requires a password on all share links');
    expect(onSaved).not.toHaveBeenCalled();
  });
});

describe('FileRequestEditDialog limits', () => {
  it('takes a limit off with an empty field', async () => {
    await open({ max_files: 5, max_file_size_bytes: 5 * 1024 * 1024 });
    await type(field('Max files'), '');
    await type(field('Max file size (MB)'), '');
    await save();
    expect(saved()).toEqual({ max_files: null, max_file_size_mb: null });
  });

  it('changes a limit to one it can use', async () => {
    await open({ max_files: 0, max_file_size_bytes: 1024 });
    await type(field('Max files'), '3');
    await type(field('Max file size (MB)'), '0.005');
    await save();
    expect(saved()).toEqual({ max_files: 3, max_file_size_mb: 0.005 });
  });

  // Limits that are shown as 0: an old one of no files, and one of 1 KB.
  it('leaves a stored limit that is shown as 0 alone, also when it is typed again', async () => {
    await open({ max_files: 0, max_file_size_bytes: 1024 });
    expect(field('Max file size (MB)').value).toBe('0');
    for (const label of ['Max files', 'Max file size (MB)']) {
      await type(field(label), '7');
      await type(field(label), '0');
    }
    await type(field('Title (optional)'), 'Receipts');
    await save();
    expect(saved()).toEqual({ title: 'Receipts' });
  });

  it('sends only what changed, whatever limits the page has', async () => {
    await open({ max_files: 0, max_file_size_bytes: 1.5 * 1024 * 1024 });
    await type(field('Title (optional)'), 'Receipts');
    await save();
    expect(saved()).toEqual({ title: 'Receipts' });
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it.each([[1.5, '1.5'], [0.3, '0.3'], [25, '25']])('shows a limit of %s MB as it is', async (mb, shown) => {
    await open({ max_file_size_bytes: Math.round(mb * 1024 * 1024) });
    expect(field('Max file size (MB)').value).toBe(shown);
  });

  it('closes without a request when nothing changed', async () => {
    await open({ is_password_protected: 1, max_files: 5 });
    await save();
    expect(saved()).toBeNull();
    expect(onClose).toHaveBeenCalledOnce();
  });
});
