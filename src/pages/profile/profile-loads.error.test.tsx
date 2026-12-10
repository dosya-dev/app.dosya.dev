import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

/**
 * Profile sections that list something: a failed first load must show the
 * error with Try again, never the "nothing here" copy, and Try again refetches.
 */
const reqMock = vi.fn();
vi.mock('@/api/req', () => ({ req: (...args: unknown[]) => reqMock(...args) }));
vi.mock('@/api/cloud-import', async (orig) => ({
  ...(await orig<typeof import('@/api/cloud-import')>()),
  listProviders: vi.fn(async () => []),
}));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const { default: SessionsPage } = await import('./sessions');
const { default: ApiKeysPage } = await import('./api');
const { default: WorkspacesPage } = await import('./workspaces');
const { default: IntegrationsPage } = await import('./integrations');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const tryAgain = () => [...container!.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'));
const errorState = () => container!.querySelector('[data-testid="error-state"]');

async function render(Page: ComponentType) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<MemoryRouter><Page /></MemoryRouter>); });
  await flush();
}

beforeEach(() => { reqMock.mockReset(); });
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
});

const cases: { name: string; Page: ComponentType; path: string; empty: string; ok: Record<string, unknown> }[] = [
  { name: 'sessions', Page: SessionsPage, path: '/api/me/sessions', empty: 'No sessions', ok: { ok: true, sessions: [] } },
  { name: 'API keys', Page: ApiKeysPage, path: '/api/me/api-keys', empty: 'No API keys yet', ok: { ok: true, keys: [] } },
  { name: 'workspaces', Page: WorkspacesPage, path: '/api/workspaces', empty: 'No workspaces', ok: { ok: true, workspaces: [] } },
  { name: 'cloud accounts', Page: IntegrationsPage, path: '/api/cloud/accounts', empty: 'No accounts connected', ok: { ok: true, accounts: [] } },
];

describe('profile lists: a failed load', () => {
  for (const c of cases) {
    it(`${c.name}: shows the error with the reason, not the empty copy, and Try again refetches`, async () => {
      let fail = true;
      reqMock.mockImplementation(async (path: string) => {
        if (path === c.path) return fail ? { ok: false, error: 'Service temporarily unavailable' } : c.ok;
        return { ok: true, workspaces: [] };
      });
      await render(c.Page);
      expect(errorState()).not.toBeNull();
      expect(container!.textContent).toContain('Service temporarily unavailable');
      expect(container!.textContent).not.toContain(c.empty);

      fail = false;
      await act(async () => { tryAgain()!.click(); });
      await flush();
      expect(reqMock.mock.calls.filter(([p]) => p === c.path)).toHaveLength(2);
      expect(errorState()).toBeNull();
      expect(container!.textContent).toContain(c.empty);
    });
  }
});
