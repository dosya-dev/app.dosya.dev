import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

// The browser itself is out of scope here: only which of intro or browser shows.
vi.mock('@/components/e2ee/encrypted-browser', () => ({ EncryptedBrowser: () => <div data-testid="vault-browser" /> }));

const { default: EncryptedPage } = await import('./encrypted');
const { useE2ee } = await import('@/stores/e2ee');
const { useWorkspace } = await import('@/stores/workspace');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  localStorage.clear();
  useE2ee.setState({ status: 'unlocked', hasIdentity: true, error: null, workspaces: [], busy: false, recoveryKeyOnce: null });
  useWorkspace.setState({ activeId: 'ws_a' });
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root!.render(<MemoryRouter><EncryptedPage /></MemoryRouter>); });
}

describe('Vault page, already unlocked', () => {
  it('a workspace new to this device shows the intro, and Continue opens the Vault', async () => {
    await mount();
    expect(document.querySelector('[data-testid="vault-intro"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="vault-browser"]')).toBeNull();
    const button = document.querySelector('[data-testid="vault-intro-continue"]') as HTMLButtonElement;
    expect(button.textContent).toBe('Continue');
    await act(async () => { button.click(); });
    expect(document.querySelector('[data-testid="vault-browser"]')).not.toBeNull();
    expect(localStorage.getItem('dosya.vault.introSeen:ws_a')).toBe('1');
  });

  it('switching to another new workspace shows it again; a seen one goes straight in', async () => {
    localStorage.setItem('dosya.vault.introSeen:ws_a', '1');
    await mount();
    expect(document.querySelector('[data-testid="vault-browser"]')).not.toBeNull();
    await act(async () => { useWorkspace.setState({ activeId: 'ws_b' }); });
    expect(document.querySelector('[data-testid="vault-intro"]')).not.toBeNull();
  });
});
