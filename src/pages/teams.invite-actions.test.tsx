import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * What the Team page offers around a pending invite, by permission.
 *
 * Copying, resending and revoking all answer to `invite_members` on the
 * server, and GET /api/team sends `invite_url: null` to a member who may not
 * have the link. The page must not show a button that can only fail.
 */

let routes: [string, unknown][] = [];
const invited: string[] = [];
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return {
    ...actual,
    API_BASE: '',
    api: async (path: string, options?: RequestInit) => {
      if (path === '/api/team/invite') invited.push(JSON.parse(String(options?.body)).email);
      const hit = routes.find(([prefix]) => path.startsWith(prefix));
      if (!hit) throw new Error(`unmocked ${path}`);
      if (hit[1] instanceof Error) throw hit[1];
      return hit[1];
    },
  };
});
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast }));

const { ApiError } = await import('@/api/client');
const { default: TeamsPage } = await import('./teams');
const { useWorkspace } = await import('@/stores/workspace');

const writeText = vi.fn(async (_text: string) => {});

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
beforeEach(() => { useWorkspace.setState({ activeId: 'ws1' }); });
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  routes = [];
  invited.length = 0;
  vi.clearAllMocks();
});

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

const NOW = Math.floor(Date.now() / 1000);
const ME = { membership_id: 'm1', user_id: 'u1', role_id: 'role_x', joined_at: NOW, name: 'Zeynep', email: 'z@example.test', is_you: true, avatar_url: null, last_active_at: NOW, root_folder_id: null, root_folder_name: null };
const OTHER = { ...ME, membership_id: 'm2', user_id: 'u2', role_id: 'role_member', name: 'Ali', email: 'a@example.test', is_you: false };
const INVITE_URL = 'https://dosya.dev/invite/tok1';
const LINK = { id: 'il1', url: 'https://dosya.dev/join/tok2', role_id: 'role_member', role_name: 'Member', max_uses: null, use_count: 0, expires_at: null, created_by_name: 'Ali' };

async function render({ permissions, inviteUrl, links = { ok: true, links: [LINK] } }: {
  permissions: Record<string, boolean>; inviteUrl: string | null; links?: unknown;
}) {
  const invite = { id: 'i1', email: 'new@example.test', role_id: 'role_member', created_at: NOW, expires_at: NOW + 86_400, invited_by_name: 'Ali', invite_url: inviteUrl };
  routes = [
    ['/api/team/invite-link', links],
    ['/api/team', { ok: true, members: [ME, OTHER], workspace: { name: 'Acme' }, invites: [invite], activity: [], stats: { members: 2, pending: 1, shares_this_week: 0 } }],
    ['/api/roles', { ok: true, roles: [] }],
    ['/api/me/permissions', { ok: true, user_id: 'u1', role_id: 'role_x', role_name: 'X', is_builtin: false, root_folder_id: null, root_folder_name: null, permissions }],
  ];
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<QueryClientProvider client={qc}><MemoryRouter><TeamsPage /></MemoryRouter></QueryClientProvider>);
  });
  await flush(); await flush();
}

const text = () => container!.textContent ?? '';
/** The row of the one pending invite, so a button elsewhere on the page never counts. */
const inviteRow = () => [...container!.querySelectorAll('bdi')].find((b) => b.textContent === 'new@example.test')!.closest('.border-b')!;
const rowButtons = () => [...inviteRow().querySelectorAll('button')].map((b) => b.textContent?.trim());
const links = () => [...container!.querySelectorAll('a')].map((a) => a.getAttribute('href'));

const REFUSED = new ApiError(403, JSON.stringify({ ok: false, error: "You don't have permission to view invite links" }));

describe('pending invites on the Team page', () => {
  it('shows a member without invite_members who was invited, and no action they may not take', async () => {
    await render({ permissions: { access_team: true, view_team_members: true }, inviteUrl: null, links: REFUSED });
    expect(text()).toContain('new@example.test');
    expect(rowButtons()).toEqual([]);
  });

  it('offers copy, resend and revoke to a member who may invite', async () => {
    await render({ permissions: { access_team: true, view_team_members: true, invite_members: true }, inviteUrl: INVITE_URL });
    expect(rowButtons()).toEqual(['Copy link', 'Resend', 'Revoke']);
  });

  it('offers no copy when the server withheld the link, but keeps resend and revoke', async () => {
    await render({ permissions: { access_team: true, view_team_members: true, invite_members: true }, inviteUrl: null });
    expect(rowButtons()).toEqual(['Resend', 'Revoke']);
  });

  it('copies the link, says whom to send it to, and that only their address can accept it', async () => {
    await render({ permissions: { access_team: true, view_team_members: true, invite_members: true }, inviteUrl: INVITE_URL });
    const copy = [...inviteRow().querySelectorAll('button')].find((b) => b.textContent?.includes('Copy link'))!;
    await act(async () => { copy.click(); });
    await flush();
    expect(writeText).toHaveBeenCalledWith(INVITE_URL);
    expect(toast.success).toHaveBeenCalledTimes(1);
    const said = toast.success.mock.calls[0].join(' ');
    // Copying sends nothing: people use this when the email did not arrive.
    expect(said).toMatch(/send it to new@example\.test/i);
    expect(said).toMatch(/only that address can accept/i);
    expect(said.toLowerCase()).not.toContain('anyone');
  });
});

describe('the rest of the Team page for a member who may not manage it', () => {
  it('does not claim there are no invite links when the server refused to list them', async () => {
    await render({ permissions: { access_team: true, view_team_members: true }, inviteUrl: null, links: REFUSED });
    expect(text()).not.toContain('No active invite links');
  });

  it('shows the invite links to a member who may invite', async () => {
    await render({ permissions: { access_team: true, view_team_members: true, invite_members: true }, inviteUrl: INVITE_URL });
    expect(text()).toContain(LINK.url);
  });

  it('lists a link whose address the server withheld, without a copy button', async () => {
    const { url: _url, ...withheld } = LINK;
    await render({
      permissions: { access_team: true, view_team_members: true, invite_members: true },
      inviteUrl: INVITE_URL,
      links: { ok: true, links: [{ ...withheld, id: 'il2', role_name: 'Admin', role_id: 'role_admin' }] },
    });
    expect(text()).not.toContain('No active invite links');
    expect(text()).not.toContain('undefined');
    const row = [...container!.querySelectorAll('.border-b')].find((r) => r.textContent?.includes('Admin') && !r.textContent.includes('new@example.test'))!;
    expect([...row.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual(['Revoke']);
  });

  it('links to the role editor and the settings only for a role that can open them', async () => {
    await render({ permissions: { access_team: true, view_team_members: true }, inviteUrl: null, links: REFUSED });
    expect(links()).not.toContain('/role-create');
    expect(links()).not.toContain('/settings');
  });

  it('keeps both links for a role that can open them', async () => {
    await render({ permissions: { access_team: true, view_team_members: true, invite_members: true, manage_roles: true, access_settings: true }, inviteUrl: INVITE_URL });
    expect(links()).toEqual(expect.arrayContaining(['/role-create', '/settings']));
  });
});

describe('inviting by email', () => {
  const field = () => document.querySelector<HTMLInputElement>('form input')!;
  const send = async () => {
    await act(async () => { field().closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await flush(); await flush();
  };
  const setField = (value: string, init: InputEventInit = {}) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), value);
    field().dispatchEvent(new InputEvent('input', { bubbles: true, ...init }));
  });
  async function openDialog(answer: Record<string, unknown>) {
    const role = { id: 'role_member', name: 'Member', is_builtin: true, permissions: {} };
    await render({ permissions: { access_team: true, view_team_members: true, invite_members: true }, inviteUrl: INVITE_URL });
    routes = [['/api/team/invite-link', { ok: true, links: [] }], ['/api/team/invite', answer], ['/api/roles', { ok: true, roles: [role] }], ...routes];
    const opener = [...container!.querySelectorAll('button')].find((b) => /^invite/i.test(b.textContent?.trim() ?? ''))!;
    await act(async () => { opener.click(); });
    await flush();
  }
  const enter = () => act(async () => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
  async function inviteWith(answer: Record<string, unknown>) {
    await openDialog(answer);
    await setField('friend@example.test');
    await enter();
    await send();
  }

  it('invites everybody in a pasted list, once each', async () => {
    await openDialog({ ok: true, email_sent: true });
    const list = 'Ada <ada@example.test>, ben@example.test; ADA@example.test\ncarl@example.test';
    await setField(list.replace('\n', ''), { inputType: 'insertFromPaste', data: list });
    expect(field().value).toBe('');
    await send();
    expect(invited).toEqual(['ada@example.test', 'ben@example.test', 'carl@example.test']);
  });

  it('invites nobody while something in the field is no address, and keeps it there', async () => {
    await openDialog({ ok: true, email_sent: true });
    await setField('ada@example.test, ben@example');
    await send();
    expect(invited).toEqual([]);
    expect(field().value).toBe('ben@example');
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('ben@example');
    // Put right, both are invited.
    await setField('ben@example.test');
    await send();
    expect(invited).toEqual(['ada@example.test', 'ben@example.test']);
  });

  it('does not invite somebody who was taken out again', async () => {
    await openDialog({ ok: true, email_sent: true });
    await setField('ada@example.test ben@example.test');
    await enter();
    const remove = document.querySelector<HTMLButtonElement>('button[aria-label="Remove ada@example.test"]')!;
    await act(async () => { remove.click(); });
    await send();
    expect(invited).toEqual(['ben@example.test']);
  });

  it('says that the invites were sent when they were', async () => {
    await inviteWith({ ok: true, email_sent: true });
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('names the address whose mail did not leave, and claims nothing was sent', async () => {
    await inviteWith({ ok: true, email_sent: false });
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error.mock.calls[0]?.join(' ')).toContain('friend@example.test');
  });
});
