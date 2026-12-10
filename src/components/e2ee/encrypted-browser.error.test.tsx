import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useE2ee, type EncryptedEntry } from '@/stores/e2ee';
import { useWorkspace } from '@/stores/workspace';
import { EncryptedBrowser } from './encrypted-browser';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  document.body.innerHTML = '';
});

/** A store call the way the store does it: clears `error`, then fails with `message` or succeeds with `ok`. */
function storeCall(fails: () => string | null, ok: () => Partial<ReturnType<typeof useE2ee.getState>> = () => ({})) {
  return vi.fn(async () => {
    useE2ee.setState({ busy: true, error: null, errorKey: null });
    const message = fails();
    useE2ee.setState(message ? { busy: false, error: message, errorKey: null } : { busy: false, ...ok() });
  });
}

const FILE: EncryptedEntry = { id: 'f1', name: 'passport.pdf', kind: 'file' };

async function render(over: Record<string, unknown> = {}) {
  useWorkspace.setState({ activeId: 'gw1' });
  useE2ee.setState({
    workspaces: [{ id: 'w1', name: 'Personal', selfFounded: true, globalWorkspaceId: 'gw1', shared: false }],
    activeWorkspaceId: 'w1',
    entries: [],
    members: [],
    busy: false,
    error: null,
    errorKey: null,
    refreshMyWorkspaces: vi.fn(async () => {}),
    openWorkspace: vi.fn(async (id: string) => { useE2ee.setState({ activeWorkspaceId: id }); }),
    refreshFolder: vi.fn(async () => {}),
    refreshMembers: vi.fn(async () => {}),
    ...over,
  } as never);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<EncryptedBrowser />); });
}

const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
const tryAgainIn = (el: ParentNode) => [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'))!;
const openSpace = async () => {
  const row = [...container!.querySelectorAll('button')].find((b) => b.getAttribute('title') === 'Personal')!;
  await act(async () => { row.click(); });
  await flush();
};

describe('EncryptedBrowser: failed loads', () => {
  it('a failed folder listing shows the error with Try again, not "No files yet", and Try again lists again', async () => {
    let fail = true;
    const refreshFolder = storeCall(() => (fail ? 'Network down' : null), () => ({ entries: [FILE] }));
    await render({ refreshFolder, refreshMembers: storeCall(() => null) });
    await openSpace();
    const alert = container!.querySelector('[data-testid="error-state"]')!;
    expect(alert).not.toBeNull();
    expect(alert.textContent).toContain('Could not load folder.');
    expect(alert.textContent).toContain('Network down');
    expect(container!.textContent).not.toContain('No files yet');

    fail = false;
    await act(async () => { tryAgainIn(alert).click(); });
    await flush();
    expect(refreshFolder).toHaveBeenCalledTimes(2);
    expect(refreshFolder).toHaveBeenLastCalledWith('');
    expect(container!.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(container!.textContent).toContain('passport.pdf');
  });

  it('a failed Space list shows the error with Try again (not "No Spaces yet"), and Try again asks again', async () => {
    let fail = true;
    const refreshMyWorkspaces = vi.fn(async () => { if (fail) useE2ee.setState({ error: 'Offline', errorKey: null }); });
    await render({ refreshMyWorkspaces, workspaces: [], activeWorkspaceId: null });
    await flush();
    const alerts = [...container!.querySelectorAll('[data-testid="error-state"]')];
    expect(alerts.length).toBeGreaterThan(0);
    expect(alerts[0].textContent).toContain('Could not check for shared Spaces.');
    expect(container!.textContent).not.toContain('No Spaces yet');

    fail = false;
    await act(async () => { tryAgainIn(alerts[0]).click(); });
    await flush();
    expect(refreshMyWorkspaces).toHaveBeenCalledTimes(2);
    expect(container!.querySelector('[data-testid="error-state"]')).toBeNull();
  });

  it('a failed member list shows the error in the Members panel, not "No members yet", and Try again loads again', async () => {
    let fail = true;
    const refreshMembers = storeCall(() => (fail ? 'Could not load members.' : null), () => ({ members: [{ userId: 'u2', email: 'ana@example.com', ed25519Pub: 'k' }] as never }));
    await render({ refreshFolder: storeCall(() => null), refreshMembers });
    await openSpace();
    const membersButton = [...container!.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Members')!;
    await act(async () => { membersButton.click(); });
    await flush();
    const dialog = document.querySelector('[role="dialog"]')!;
    const alert = dialog.querySelector('[data-testid="error-state"]')!;
    expect(alert).not.toBeNull();
    expect(alert.textContent).toContain('Could not load members.');
    expect(dialog.textContent).not.toContain('No members yet.');

    fail = false;
    await act(async () => { tryAgainIn(alert).click(); });
    await flush();
    expect(refreshMembers).toHaveBeenCalledTimes(2);
    expect(dialog.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(dialog.textContent).toContain('ana@example.com');
  });
});
