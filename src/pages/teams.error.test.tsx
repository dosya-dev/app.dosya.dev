import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Routes the mocked api(): first path prefix that matches wins. A value that is
// an Error is thrown, anything else is resolved.
let routes: [string, unknown][] = [];
const apiMock = vi.fn(async (path: string) => {
  const hit = routes.find(([prefix]) => path.startsWith(prefix));
  if (!hit) throw new Error(`unmocked ${path}`);
  if (hit[1] instanceof Error) throw hit[1];
  return hit[1];
});
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, API_BASE: '', api: (path: string) => apiMock(path) };
});
const { ApiError } = await import('@/api/client');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  routes = [];
  apiMock.mockClear();
});

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const tryAgainButtons = () => [...container!.querySelectorAll('button')].filter((b) => b.textContent?.includes('Try again'));
const errorStates = () => container!.querySelectorAll('[data-testid="error-state"]');
const calls = (prefix: string) => apiMock.mock.calls.filter(([p]) => p.startsWith(prefix)).length;

async function render(node: React.ReactNode, { path = '/', url = '/' }: { path?: string; url?: string } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[url]}><Routes><Route path={path} element={node} /></Routes></MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush(); await flush();
}
const serverError = () => new ApiError(500, JSON.stringify({ ok: false, error: 'Database is busy' }));

const { default: TeamsPage } = await import('./teams');
const { useWorkspace } = await import('@/stores/workspace');

const NOW = Math.floor(Date.now() / 1000);
const ME = { membership_id: 'm1', user_id: 'u1', role_id: 'role_owner', joined_at: NOW, name: 'Zeynep', email: 'z@example.test', is_you: true, avatar_url: null, last_active_at: NOW, root_folder_id: null, root_folder_name: null };
const OTHER = { ...ME, membership_id: 'm2', user_id: 'u2', role_id: 'role_member', name: 'Ali', email: 'a@example.test', is_you: false };
const TEAM = {
  ok: true, members: [ME, OTHER], workspace: { name: 'Acme' }, invites: [], activity: [],
  stats: { members: 2, pending: 0, shares_this_week: 0 },
};
const PERMS = { ok: true, user_id: 'u1', role_id: 'role_owner', role_name: 'Owner', is_builtin: true, root_folder_id: null, root_folder_name: null, permissions: { manage_roles: true, invite_members: true, view_activity: true } };

function table(team: unknown, links: unknown = { ok: true, links: [] }) {
  routes = [
    ['/api/team/invite-link', links],
    ['/api/team', team],
    ['/api/roles', { ok: true, roles: [] }],
    ['/api/me/permissions', PERMS],
    ['/api/folders', { ok: true, folders: [] }],
  ];
}

beforeEach(() => { useWorkspace.setState({ activeId: 'ws1' }); });

describe('team page: a failed load', () => {
  it('members, pending invites and activity show the error, not their empty copy, and Try again reloads', async () => {
    table(serverError());
    await render(<TeamsPage />);
    expect(container!.textContent).toContain("Could not load team members");
    expect(errorStates().length).toBe(3);
    expect(container!.textContent).not.toContain('No pending invites');
    expect(container!.textContent).not.toContain('No activity yet');
    expect(container!.textContent).toContain('Database is busy');

    table(TEAM);
    await act(async () => { tryAgainButtons()[1].click(); });
    await flush(); await flush();
    expect(calls('/api/team?')).toBe(2);
    expect(errorStates().length).toBe(0);
    expect(container!.textContent).toContain('Ali');
    expect(container!.textContent).toContain('No pending invites');
    expect(container!.textContent).toContain('No activity yet');
  });

  it('a failed invite-link load shows its own error, not "no active invite links"', async () => {
    table(TEAM, serverError());
    await render(<TeamsPage />);
    expect(container!.textContent).toContain('Ali');
    expect(errorStates().length).toBe(1);
    expect(container!.textContent).not.toContain('No active invite links');

    table(TEAM);
    await act(async () => { tryAgainButtons()[0].click(); });
    await flush(); await flush();
    expect(calls('/api/team/invite-link')).toBe(2);
    expect(errorStates().length).toBe(0);
    expect(container!.textContent).toContain('No active invite links');
  });

  it('a 403 on invite links (no invite_members) is not a failure: the page loads', async () => {
    table(TEAM, new ApiError(403, JSON.stringify({ ok: false, error: "You don't have permission to view invite links" })));
    await render(<TeamsPage />);
    expect(container!.textContent).toContain('Ali');
    expect(errorStates().length).toBe(0);
    expect(container!.textContent).toContain('No active invite links');
  });
});
