import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ApiError } from '@/api/client';
import type { CloudAccount, CloudEntryDto } from '@/api/cloud-import';

const listAccountsMock = vi.fn();
const browseMock = vi.fn();
vi.mock('@/api/cloud-import', () => ({
  listAccounts: (...args: unknown[]) => listAccountsMock(...args),
  browse: (...args: unknown[]) => browseMock(...args),
}));

const toastErrorMock = vi.fn();
vi.mock('@/lib/toast', () => ({
  toast: { error: (...args: unknown[]) => toastErrorMock(...args), success: vi.fn(), info: vi.fn() },
}));

const { ProviderPickerDialog } = await import('./provider-picker-dialog');
const { useCloudImports } = await import('@/stores/cloud-imports');
const { useWorkspace } = await import('@/stores/workspace');

// Base UI's Checkbox re-dispatches the click as a bubbling PointerEvent on its
// hidden <input> sibling; jsdom has no PointerEvent, so alias it to MouseEvent
// (same fix as select-checkbox.test.tsx).
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const w = window as unknown as { PointerEvent?: typeof MouseEvent; MouseEvent: typeof MouseEvent };
  if (!w.PointerEvent) {
    w.PointerEvent = w.MouseEvent;
  }
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function flush(ticks = 20) {
  for (let i = 0; i < ticks; i++) await Promise.resolve();
  // React 19 can schedule some effect flushing via a macrotask (MessageChannel),
  // which a microtask-only drain above won't catch - hop a real macrotask too.
  await new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
  listAccountsMock.mockReset();
  browseMock.mockReset();
  toastErrorMock.mockReset();
  useWorkspace.setState({ activeId: 'ws1' });
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
});

function account(over: Partial<CloudAccount> = {}): CloudAccount {
  return {
    id: 'acc1', provider: 'google', account_email: 'user@example.com',
    account_name: 'User', created_at: 0, ...over,
  };
}

function cloudEntry(over: Partial<CloudEntryDto> = {}): CloudEntryDto {
  return { id: 'e1', name: 'Report.pdf', kind: 'file', size: 100, ...over };
}

async function renderDialog(props: Partial<Parameters<typeof ProviderPickerDialog>[0]> = {}) {
  const onOpenChange = vi.fn();
  const current: Parameters<typeof ProviderPickerDialog>[0] = {
    open: true,
    onOpenChange,
    provider: 'google',
    destFolderId: null,
    ...props,
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(ProviderPickerDialog, current));
    await flush();
  });
  // Re-renders the SAME mounted root with new props (does not unmount), so
  // hook state genuinely persists across an open/close toggle - this is the
  // precondition IMPORTANT 1's fix is about, and unmount+remount would not
  // exercise it (a fresh mount always has fresh state regardless of the bug).
  async function rerender(next: Partial<Parameters<typeof ProviderPickerDialog>[0]>) {
    Object.assign(current, next);
    await act(async () => {
      root!.render(createElement(ProviderPickerDialog, current));
      await flush();
    });
  }
  return { onOpenChange, rerender };
}

function findButton(text: string): HTMLButtonElement {
  const btn = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
  if (!btn) throw new Error(`button "${text}" not found. Buttons on screen: ${
    [...document.querySelectorAll('button')].map((b) => JSON.stringify(b.textContent?.trim())).join(', ')
  }`);
  return btn as HTMLButtonElement;
}

async function click(el: Element) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
  });
}

describe('ProviderPickerDialog - no account connected', () => {
  it('offers a connect link built from the real /api/cloud/connect/:provider route, not a listing', async () => {
    listAccountsMock.mockResolvedValue([]);
    await renderDialog();
    expect(document.body.textContent).toContain('No account connected yet.');
    const link = document.querySelector('a[href$="/api/cloud/connect/google"]');
    expect(link).not.toBeNull();
    expect(link!.textContent).toContain('Connect an account');
  });
});

describe('ProviderPickerDialog - selection and import', () => {
  it('disables Import with an empty selection, and enables it once something is checked', async () => {
    listAccountsMock.mockResolvedValue([account()]);
    browseMock.mockResolvedValue({ entries: [cloudEntry({ id: 'f1', name: 'a.pdf' })], cursor: null });
    await renderDialog();

    const importBtn = findButton('Import');
    expect(importBtn.disabled).toBe(true);

    const checkbox = document.querySelector<HTMLElement>('[role="checkbox"]');
    expect(checkbox).not.toBeNull();
    await click(checkbox!);

    expect(findButton('Import').disabled).toBe(false);
  });

  it('Import calls start() with the exact { accountId, workspaceId, destFolderId, selection } shape, then closes', async () => {
    listAccountsMock.mockResolvedValue([account({ id: 'acc7' })]);
    browseMock.mockResolvedValue({
      entries: [cloudEntry({ id: 'f1', name: 'a.pdf', kind: 'file', size: 42 })],
      cursor: null,
    });
    const startMock = vi.fn().mockResolvedValue('job1');
    const previousStart = useCloudImports.getState().start;
    useCloudImports.setState({ start: startMock });

    try {
      const { onOpenChange } = await renderDialog({ destFolderId: 'dest1' });

      await click(document.querySelector<HTMLElement>('[role="checkbox"]')!);
      await click(findButton('Import'));

      expect(startMock).toHaveBeenCalledTimes(1);
      expect(startMock).toHaveBeenCalledWith({
        accountId: 'acc7',
        workspaceId: 'ws1',
        destFolderId: 'dest1',
        selection: [
          { id: 'f1', name: 'a.pdf', kind: 'file', size: 42, mimeType: undefined, exportMime: null },
        ],
      });
      expect(onOpenChange).toHaveBeenCalledWith(false);
    } finally {
      useCloudImports.setState({ start: previousStart });
    }
  });

  it('(MINOR 12) a rejected start() surfaces a toast, keeps the dialog open, and re-enables Import', async () => {
    // Before this fix, `void onImport()` at the click handler had no catch:
    // a real 4xx from createImport (stale account, deleted destination
    // folder, ...) rejected unhandled - the dialog just sat there with
    // "Starting..." forever and no explanation.
    listAccountsMock.mockResolvedValue([account({ id: 'acc7' })]);
    browseMock.mockResolvedValue({
      entries: [cloudEntry({ id: 'f1', name: 'a.pdf', kind: 'file', size: 42 })],
      cursor: null,
    });
    const startMock = vi.fn().mockRejectedValue(
      new ApiError(400, JSON.stringify({ ok: false, error: 'Destination folder not found' })),
    );
    const previousStart = useCloudImports.getState().start;
    useCloudImports.setState({ start: startMock });

    try {
      const { onOpenChange } = await renderDialog({ destFolderId: 'dest1' });

      await click(document.querySelector<HTMLElement>('[role="checkbox"]')!);
      await click(findButton('Import'));

      expect(startMock).toHaveBeenCalledTimes(1);
      // Dialog stays open: onOpenChange is never called with false.
      expect(onOpenChange).not.toHaveBeenCalledWith(false);
      // The real server message surfaced, not a generic fallback.
      expect(toastErrorMock).toHaveBeenCalledTimes(1);
      expect(toastErrorMock.mock.calls[0].join(' ')).toContain('Destination folder not found');
      // starting reverted, so the button is clickable again (not stuck on
      // "Starting...").
      expect(findButton('Import').disabled).toBe(false);
    } finally {
      useCloudImports.setState({ start: previousStart });
    }
  });

  it('an unsupported entry renders a disabled checkbox that cannot be checked', async () => {
    listAccountsMock.mockResolvedValue([account()]);
    browseMock.mockResolvedValue({
      entries: [cloudEntry({ id: 'bad1', name: 'weird.xyz', unsupported: true })],
      cursor: null,
    });
    await renderDialog();

    const checkbox = document.querySelector<HTMLElement>('[role="checkbox"]');
    expect(checkbox).not.toBeNull();
    expect(checkbox!.getAttribute('data-disabled')).not.toBeNull();

    await click(checkbox!);
    expect(findButton('Import').disabled).toBe(true);
    expect(document.body.textContent).toContain('Cannot be imported');
  });
});

describe('ProviderPickerDialog - RECONNECT_REQUIRED', () => {
  it('replaces the listing with a reconnect prompt instead of an empty folder', async () => {
    listAccountsMock.mockResolvedValue([account()]);
    browseMock.mockRejectedValue(
      new ApiError(401, JSON.stringify({ ok: false, error: 'Reconnect needed', code: 'RECONNECT_REQUIRED' })),
    );
    await renderDialog();

    expect(document.body.textContent).toContain('needs to be reconnected');
    expect(document.body.textContent).not.toContain('This folder is empty.');
    const link = document.querySelector('a[href$="/api/cloud/connect/google"]');
    expect(link).not.toBeNull();
    expect(link!.textContent).toContain('Reconnect');
  });
});

describe('ProviderPickerDialog - RATE_LIMITED (429) notice', () => {
  it('shows the amber rate-limit notice carrying the real retry-after seconds', async () => {
    listAccountsMock.mockResolvedValue([account()]);
    browseMock.mockRejectedValue(
      new ApiError(429, JSON.stringify({ ok: false, code: 'RATE_LIMITED', retryAfterSeconds: 8 })),
    );
    await renderDialog();

    expect(document.body.textContent).toContain('retrying automatically in');
    expect(document.body.textContent).toContain('8s');
    // Not treated as a reconnect case or a fatal error (own decision from the
    // brief): no reconnect prompt, and the folder is not reported empty.
    expect(document.body.textContent).not.toContain('needs to be reconnected');
    expect(document.body.textContent).not.toContain('This folder is empty.');
  });
});

describe('ProviderPickerDialog - selection survives navigation (component level)', () => {
  it('ticking an entry, entering its folder, then going back via the breadcrumb keeps it checked', async () => {
    listAccountsMock.mockResolvedValue([account()]);
    browseMock.mockResolvedValueOnce({
      entries: [cloudEntry({ id: 'folder1', name: 'Photos', kind: 'folder' })],
      cursor: null,
    });
    await renderDialog();

    await click(document.querySelector<HTMLElement>('[aria-label="Select Photos"]')!);
    expect(document.querySelector('[aria-label="Select Photos"]')!.getAttribute('aria-checked')).toBe('true');

    browseMock.mockResolvedValueOnce({
      entries: [cloudEntry({ id: 'nested1', name: 'Nested.pdf' })],
      cursor: null,
    });
    await click(findButton('Photos'));
    expect(document.body.textContent).toContain('1 selected');

    browseMock.mockResolvedValueOnce({
      entries: [cloudEntry({ id: 'folder1', name: 'Photos', kind: 'folder' })],
      cursor: null,
    });
    await click(findButton('Home'));

    expect(document.body.textContent).toContain('1 selected');
    expect(document.querySelector('[aria-label="Select Photos"]')!.getAttribute('aria-checked')).toBe('true');
  });
});

describe('ProviderPickerDialog - account resets on a provider switch (stale-account regression guard)', () => {
  it('does not keep browsing the old provider\'s account when provider changes on the same mounted instance', async () => {
    // files.tsx keeps a single ProviderPickerDialog mounted and just swaps the
    // `provider` prop when the user picks a different cloud service - it
    // never unmounts the dialog. `setAccountId((current) => current ?? ...)`
    // kept whatever account id was already selected (the google one) even
    // though it doesn't belong to onedrive's account list at all, so the
    // browser kept fetching the google account's files under the onedrive
    // dialog. The fix only keeps `current` when it's still one of the new
    // provider's accounts.
    listAccountsMock.mockResolvedValue([
      account({ id: 'g1', provider: 'google', account_email: 'g@example.com' }),
      account({ id: 'o1', provider: 'onedrive', account_email: 'o@example.com' }),
    ]);
    browseMock.mockResolvedValue({ entries: [], cursor: null });

    const { rerender } = await renderDialog({ provider: 'google' });
    expect(browseMock).toHaveBeenLastCalledWith(expect.objectContaining({ accountId: 'g1' }));

    await rerender({ provider: 'onedrive' });

    expect(browseMock).toHaveBeenLastCalledWith(expect.objectContaining({ accountId: 'o1' }));
  });
});

describe('ProviderPickerDialog - initialAccountId preselect (per-account Import buttons)', () => {
  it('preselects the requested account over the default first-account pick', async () => {
    listAccountsMock.mockResolvedValue([
      account({ id: 'o1', provider: 'onedrive', account_email: 'o1@example.com' }),
      account({ id: 'o2', provider: 'onedrive', account_email: 'o2@example.com' }),
    ]);
    browseMock.mockResolvedValue({ entries: [], cursor: null });

    await renderDialog({ provider: 'onedrive', initialAccountId: 'o2' });

    expect(browseMock).toHaveBeenLastCalledWith(expect.objectContaining({ accountId: 'o2' }));
  });

  it('falls back to the first account when the requested id does not belong to this provider', async () => {
    listAccountsMock.mockResolvedValue([
      account({ id: 'o1', provider: 'onedrive', account_email: 'o1@example.com' }),
    ]);
    browseMock.mockResolvedValue({ entries: [], cursor: null });

    await renderDialog({ provider: 'onedrive', initialAccountId: 'g-stale' });

    expect(browseMock).toHaveBeenLastCalledWith(expect.objectContaining({ accountId: 'o1' }));
  });
});

describe('ProviderPickerDialog - long folder names', () => {
  // jsdom has no layout, so this asserts the classes. The trail wraps between
  // folders, but one name is a single line and has to be cut on its own.
  it('cuts a folder name of 255 characters in the trail, with the whole name in a tooltip', async () => {
    const long = 'n'.repeat(255);
    listAccountsMock.mockResolvedValue([account()]);
    browseMock.mockResolvedValue({ entries: [cloudEntry({ id: 'folder1', name: long, kind: 'folder' })], cursor: null });
    await renderDialog();
    // The icon in front of the name keeps its size.
    expect(findButton(long)!.previousElementSibling!.getAttribute('class')).toContain('shrink-0');
    await click(findButton(long));

    const crumb = [...document.querySelectorAll('[data-testid="cloud-import-breadcrumbs"] button')].at(-1)!;
    expect(crumb.textContent).toBe(long);
    expect(crumb.className).toContain('truncate');
    expect(crumb.className).toContain('max-w-48');
    expect(crumb.getAttribute('title')).toBe(long);
  });
});

describe('ProviderPickerDialog - reset on reopen (IMPORTANT 1 regression guard)', () => {
  it('clears crumbs and selection when closed and reopened while the component stays mounted', async () => {
    listAccountsMock.mockResolvedValue([account()]);
    browseMock.mockResolvedValueOnce({
      entries: [cloudEntry({ id: 'folder1', name: 'Photos', kind: 'folder' })],
      cursor: null,
    });
    const { rerender } = await renderDialog();

    await click(document.querySelector<HTMLElement>('[aria-label="Select Photos"]')!);
    browseMock.mockResolvedValueOnce({
      entries: [cloudEntry({ id: 'nested1', name: 'Nested.pdf' })],
      cursor: null,
    });
    await click(findButton('Photos'));
    expect(document.body.textContent).toContain('1 selected');
    expect(document.querySelector('[data-testid="cloud-import-breadcrumbs"]')!.textContent?.trim())
      .toBe('Home/Photos');

    // Close, then reopen on the SAME root (no unmount) - this is the exact
    // scenario IMPORTANT 1 named: the dialog must not resurrect the stale
    // crumbs/selection from before it was closed.
    await rerender({ open: false });
    browseMock.mockResolvedValueOnce({
      entries: [cloudEntry({ id: 'folder1', name: 'Photos', kind: 'folder' })],
      cursor: null,
    });
    await rerender({ open: true });

    expect(document.body.textContent).toContain('0 selected');
    expect(document.querySelector('[data-testid="cloud-import-breadcrumbs"]')!.textContent?.trim())
      .toBe('Home');
  });
});

describe('ProviderPickerDialog: a failed accounts load', () => {
  it('ends the spinner in an error with Try again, which lists the accounts again', async () => {
    listAccountsMock.mockRejectedValueOnce(new Error('offline'));
    await renderDialog();
    expect(document.querySelector('[data-testid="error-state"]')).not.toBeNull();
    expect(document.body.textContent).not.toContain('No account connected yet');

    listAccountsMock.mockResolvedValueOnce([]);
    const retry = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'))!;
    await act(async () => { retry.click(); await flush(); });
    expect(listAccountsMock).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[data-testid="error-state"]')).toBeNull();
  });
});
