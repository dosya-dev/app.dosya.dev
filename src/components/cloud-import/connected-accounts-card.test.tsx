import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { CloudAccount } from '@/api/cloud-import';

const listAccountsMock = vi.fn();
const listJobsMock = vi.fn();
const disconnectAccountMock = vi.fn();
vi.mock('@/api/cloud-import', () => ({
  listAccounts: (...args: unknown[]) => listAccountsMock(...args),
  listJobs: (...args: unknown[]) => listJobsMock(...args),
  disconnectAccount: (...args: unknown[]) => disconnectAccountMock(...args),
}));

const toastSuccessMock = vi.fn();
const toastErrorMock = vi.fn();
vi.mock('@/lib/toast', () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccessMock(...args),
    error: (...args: unknown[]) => toastErrorMock(...args),
    info: vi.fn(),
  },
}));

const { ConnectedAccountsCard } = await import('./connected-accounts-card');
const { useCloudImports } = await import('@/stores/cloud-imports');
const { ApiError } = await import('@/api/client');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function flush(ticks = 20) {
  for (let i = 0; i < ticks; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
}

const ACCOUNTS: CloudAccount[] = [
  { id: 'cca_g', provider: 'google', account_email: 'g@example.com', account_name: 'G', created_at: 0 },
  { id: 'cca_o', provider: 'onedrive', account_email: 'o@example.com', account_name: 'O', created_at: 100 },
];

async function render(provider: string, onImport?: (accountId: string) => void) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(ConnectedAccountsCard, { provider, onImport }));
    await flush();
  });
}

const dialog = () => document.querySelector<HTMLElement>('[data-testid="disconnect-account-dialog"]');
const button = (within: ParentNode, label: string) => [...within.querySelectorAll('button')].find((b) => b.textContent === label)!;
async function press(b: HTMLButtonElement) {
  await act(async () => { b.click(); await flush(); });
}

beforeEach(() => {
  vi.clearAllMocks();
  listAccountsMock.mockResolvedValue(ACCOUNTS);
  listJobsMock.mockResolvedValue([]);
  disconnectAccountMock.mockResolvedValue({ ok: true });
  useCloudImports.setState({ jobs: [] });
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
    await flush();
  });
  container?.remove();
  root = null;
  container = null;
});

describe('ConnectedAccountsCard', () => {
  it('shows only the given provider\'s accounts, with email and connection date', async () => {
    await render('onedrive');

    expect(container!.textContent).toContain('o@example.com');
    expect(container!.textContent).toContain('Connected');
    // The google account must not leak into the onedrive card.
    expect(container!.textContent).not.toContain('g@example.com');
  });

  it('shows the empty state once loaded with no matching accounts', async () => {
    listAccountsMock.mockResolvedValue([ACCOUNTS[0]]);
    await render('onedrive');

    expect(container!.textContent).toContain('No OneDrive account connected yet.');
  });

  it('asks before it disconnects, and says what goes and what stays', async () => {
    await render('onedrive');
    await press(button(container!, 'Disconnect'));

    expect(disconnectAccountMock).not.toHaveBeenCalled();
    expect(dialog()!.querySelector('[data-slot="dialog-title"]')!.textContent).toBe('Are you sure?');
    expect(dialog()!.querySelector('[data-slot="dialog-description"]')!.textContent).toBe(
      'You are disconnecting o@example.com. Imports from it that are still running stop, and its list of past imports is removed. Files you already imported stay in dosya.',
    );
    // The safe answer has the focus: Enter must not disconnect.
    expect(document.activeElement).toBe(button(dialog()!, 'Cancel'));

    await press(button(dialog()!, 'Cancel'));
    expect(dialog()).toBeNull();
    expect(disconnectAccountMock).not.toHaveBeenCalled();
    expect(container!.textContent).toContain('o@example.com');
  });

  it('disconnects the account after the answer, and shows the accounts and imports that are left', async () => {
    useCloudImports.setState({ jobs: [{ id: 'job1', provider: 'onedrive', status: 'complete' }] as never });
    await render('onedrive');
    expect(listAccountsMock).toHaveBeenCalledTimes(1);

    await press(button(container!, 'Disconnect'));
    listAccountsMock.mockResolvedValue([ACCOUNTS[0]]);
    await press(button(dialog()!, 'Disconnect'));

    expect(disconnectAccountMock.mock.calls).toEqual([['cca_o']]);
    expect(dialog()).toBeNull();
    expect(listAccountsMock).toHaveBeenCalledTimes(2);
    expect(toastSuccessMock).toHaveBeenCalled();
    expect(container!.textContent).toContain('No OneDrive account connected yet.');
    // The page lists the imports as well, and the server has removed them.
    expect(useCloudImports.getState().jobs).toEqual([]);
  });

  it('sends one request however often the answer is pressed, and cannot be closed meanwhile', async () => {
    let done: ((v: unknown) => void) | null = null;
    disconnectAccountMock.mockImplementation(() => new Promise((resolve) => { done = resolve; }));
    await render('onedrive');
    await press(button(container!, 'Disconnect'));
    const answer = button(dialog()!, 'Disconnect');
    await press(answer);
    await press(answer);
    expect(answer.disabled).toBe(true);
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await flush();
    });
    expect(dialog()).not.toBeNull();
    expect(disconnectAccountMock).toHaveBeenCalledTimes(1);
    await act(async () => { done!({ ok: true }); await flush(); });
    expect(dialog()).toBeNull();
  });

  it('keeps the account and the question when it fails, and says why', async () => {
    disconnectAccountMock.mockRejectedValueOnce(new ApiError(404, JSON.stringify({ ok: false, error: 'Account not found' })));
    await render('onedrive');
    await press(button(container!, 'Disconnect'));
    await press(button(dialog()!, 'Disconnect'));

    expect(toastErrorMock).toHaveBeenCalledWith('Disconnect failed', 'Account not found');
    expect(container!.textContent).toContain('o@example.com');
    await press(button(dialog()!, 'Disconnect'));
    expect(disconnectAccountMock).toHaveBeenCalledTimes(2);
    expect(dialog()).toBeNull();
  });

  it('shows an Import button per account when onImport is given, calling it with the account id', async () => {
    const onImport = vi.fn();
    await render('onedrive', onImport);

    const button = [...container!.querySelectorAll('button')]
      .find((b) => b.textContent === 'Import')!;
    expect(button).toBeTruthy();
    await act(async () => {
      button.click();
      await flush();
    });

    expect(onImport).toHaveBeenCalledWith('cca_o');
  });

  it('shows no Import button without onImport', async () => {
    await render('onedrive');
    expect([...container!.querySelectorAll('button')].some((b) => b.textContent === 'Import')).toBe(false);
  });
});

describe('ConnectedAccountsCard: a failed load', () => {
  it('shows a compact error with Try again instead of hiding, and Try again shows the accounts', async () => {
    listAccountsMock.mockRejectedValueOnce(new Error('offline'));
    await render('google');
    expect(container!.querySelector('[data-testid="error-state"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="connected-accounts-card"]')).toBeNull();

    const retry = [...container!.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'))!;
    await act(async () => { retry.click(); await flush(); });
    expect(listAccountsMock).toHaveBeenCalledTimes(2);
    expect(container!.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(container!.textContent).toContain('g@example.com');
  });
});
