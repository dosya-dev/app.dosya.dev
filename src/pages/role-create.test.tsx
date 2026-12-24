/**
 * The role editor sends what the admin changed and nothing else. It can stay
 * open for an hour while a colleague edits the same role, so a field sent back
 * unchanged would undo their work. And until the role is on screen there is
 * nothing to save: an unfilled form reads as "every permission off".
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Link, MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

interface Role {
  id: string; name: string; is_builtin: boolean; is_custom: boolean;
  permissions: Record<string, boolean>;
  allowed_ips: string | null; active_hours: string | null;
  requests_per_minute: number | null; egress_bytes_per_day: number | null;
  max_file_size_bytes: number | null; max_concurrent_transfers: number | null;
}

// The roles as the server holds them. A PUT is applied the way
// PUT /api/roles/:id does it: a field that is not in the body is left alone.
let server: Role[] = [];
let writes: { method: string; path: string; body: Record<string, unknown> }[] = [];
/** Replaces the answer to GET /api/roles when set. */
let list: (() => unknown) | null = null;
/** What becomes of the next writes, in order. Without one a write is stored and answered. */
type Outcome = (store: () => void) => unknown;
let outcomes: Outcome[] = [];
/** The error the real client throws for an answer with this status. */
const answered = (status: number, body: string) => new ApiError(status, body);
const refused = (status: number, error: string): Outcome => () => { throw answered(status, JSON.stringify({ ok: false, error })); };

vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return {
    ...actual,
    API_BASE: '',
    api: async (path: string, init?: { method?: string; body?: string }) => {
      if (path.startsWith('/api/me/permissions')) {
        return { ok: true, user_id: 'u1', role_id: 'role_owner', role_name: 'Owner', is_builtin: true, root_folder_id: null, root_folder_name: null, permissions: ALL };
      }
      if (init?.method === 'PUT' || init?.method === 'POST') {
        const body = JSON.parse(init.body!) as Record<string, unknown>;
        writes.push({ method: init.method, path, body });
        const store = () => {
          const role = server.find((r) => path === `/api/roles/${r.id}`);
          if (!role) return;
          const { permissions, active_hours, ...rest } = body as { permissions?: Record<string, boolean>; active_hours?: unknown };
          Object.assign(role, rest);
          if (permissions) role.permissions = { ...role.permissions, ...permissions };
          if (active_hours !== undefined) role.active_hours = active_hours === null ? null : JSON.stringify(active_hours);
        };
        const outcome = outcomes.shift();
        if (outcome) return outcome(store);
        store();
        return { ok: true };
      }
      if (path.startsWith('/api/roles')) {
        if (list) return list();
        return { ok: true, roles: structuredClone(server) };
      }
      return { ok: true };
    },
  };
});

const toasts: { kind: string; title: string; body?: string }[] = [];
vi.mock('@/lib/toast', () => ({
  toast: {
    info: (title: string, body?: string) => toasts.push({ kind: 'info', title, body }),
    error: (title: string, body?: string) => toasts.push({ kind: 'error', title, body }),
    success: (title: string, body?: string) => toasts.push({ kind: 'success', title, body }),
  },
}));

const { default: RoleCreatePage } = await import('./role-create');
const { useWorkspace } = await import('@/stores/workspace');
const { ApiError } = await import('@/api/client');

const ALL = {
  manage_roles: true, upload_files: true, download_files: true, delete_own_files: true, delete_any_file: true,
  rename_files: true, create_share_links: true,
};
const contractor = (over: Partial<Role> = {}): Role => ({
  id: 'role_x', name: 'Contractor', is_builtin: false, is_custom: true,
  permissions: { upload_files: true, download_files: true, delete_any_file: true, create_share_links: false },
  allowed_ips: null, active_hours: null, requests_per_minute: null, egress_bytes_per_day: null,
  max_file_size_bytes: null, max_concurrent_transfers: null, ...over,
});
/** A role with every limit set, stored the way the server stores it. */
const limited = () => contractor({
  allowed_ips: '10.0.0.0/8',
  active_hours: JSON.stringify({ tz: 'Europe/Berlin', days: [5, 1, 2], from: '08:00', to: '16:00' }),
  requests_per_minute: 60, egress_bytes_per_day: 2 * 1024 ** 3, max_file_size_bytes: 5 * 1024 ** 2, max_concurrent_transfers: 3,
});

let root: Root | null = null;
let hrefs: string[] = [];
const realLocation = Object.getOwnPropertyDescriptor(window, 'location')!;

vi.setConfig({ testTimeout: 20_000 });
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // Base UI's Checkbox re-dispatches a click as a PointerEvent; jsdom has none.
  const w = window as unknown as { PointerEvent?: typeof MouseEvent; MouseEvent: typeof MouseEvent };
  if (!w.PointerEvent) w.PointerEvent = w.MouseEvent;
});
beforeEach(() => {
  server = [contractor()];
  writes = [];
  list = null;
  outcomes = [];
  toasts.length = 0;
  hrefs = [];
  useWorkspace.setState({ activeId: 'ws1' });
  // jsdom refuses a real navigation; capture the assignment instead.
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { set href(v: string) { hrefs.push(v); }, get href() { return hrefs.at(-1) ?? ''; } },
  });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  document.body.innerHTML = '';
  Object.defineProperty(window, 'location', realLocation);
});

const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

async function open(url = '/role-create?edit=role_x') {
  const box = document.createElement('div');
  document.body.appendChild(box);
  root = createRoot(box);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[url]}>
          <Link to="/role-create?edit=role_x">go to x</Link>
          <Link to="/role-create?edit=role_y">go to y</Link>
          <Link to="/role-create">go to new</Link>
          <RoleCreatePage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

const buttons = (text: string) => [...document.querySelectorAll('button')].filter((b) => b.textContent?.trim() === text);
const saveButton = () => buttons('Save changes')[0];
const errorState = () => document.querySelector('[data-testid="error-state"]');
const alertText = () => document.querySelector('[role="alert"]')?.textContent;
const field = (label: string) => {
  const l = [...document.querySelectorAll('label')].find((x) => x.textContent?.trim() === label)!;
  return document.getElementById(l.htmlFor) as HTMLInputElement | HTMLTextAreaElement;
};
/** The switch in the row of a permission. */
const permission = (label: string) => {
  const p = [...document.querySelectorAll('p')].find((x) => x.textContent?.trim() === label)!;
  return p.parentElement!.parentElement!.querySelector('button')!;
};
const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); await flush(); };
const type = async (el: HTMLInputElement | HTMLTextAreaElement, v: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

describe('role editor: a save sends only what was changed', () => {
  it('a rename leaves what a colleague changed in the meantime alone', async () => {
    await open();
    // Meanwhile, elsewhere: deleting is taken away and an address limit added.
    server = [contractor({ permissions: { upload_files: true, download_files: true, delete_any_file: false, create_share_links: false }, allowed_ips: '10.0.0.0/8' })];

    await type(field('Role name'), 'Contractors');
    await click(saveButton());

    expect(writes).toEqual([{ method: 'PUT', path: '/api/roles/role_x', body: { name: 'Contractors' } }]);
    expect(server[0]).toMatchObject({ name: 'Contractors', allowed_ips: '10.0.0.0/8' });
    expect(server[0].permissions.delete_any_file).toBe(false);
    expect(hrefs).toEqual(['/settings#roles']);
  });

  it('one switched permission is the only one in the request', async () => {
    await open();
    await click(permission('Create share links'));
    await click(saveButton());
    expect(writes.map((w) => w.body)).toEqual([{ permissions: { create_share_links: true } }]);
  });

  it('a permission switched on and off again is not a change', async () => {
    await open();
    await click(permission('Create share links'));
    await click(permission('Create share links'));
    await type(field('Requests per minute'), '30');
    await click(saveButton());
    expect(writes.map((w) => w.body)).toEqual([{ requests_per_minute: 30 }]);
  });

  it('a limit that was cleared is sent as cleared, the others not at all', async () => {
    const cases: [string, Record<string, unknown>][] = [
      ['Allowed IP ranges', { allowed_ips: '' }],
      ['Requests per minute', { requests_per_minute: null }],
      ['Egress per day (GB)', { egress_bytes_per_day: null }],
      ['Max file size (MB)', { max_file_size_bytes: null }],
      ['Max concurrent transfers', { max_concurrent_transfers: null }],
    ];
    for (const [label, body] of cases) {
      server = [limited()];
      writes = [];
      await open();
      expect(field(label).value, label).not.toBe('');
      await type(field(label), '');
      await click(saveButton());
      expect(writes.map((w) => w.body), label).toEqual([body]);
      act(() => root!.unmount());
      document.body.innerHTML = '';
    }
  });

  it('active hours are sent when they are switched off', async () => {
    server = [limited()];
    await open();
    await click(document.querySelector('[role="checkbox"]') as HTMLElement);
    await click(saveButton());
    expect(writes.map((w) => w.body)).toEqual([{ active_hours: null }]);
  });

  it('a limit the form can only show rounded, and days stored in another order, are not sent back', async () => {
    // 100 bytes a day shows as 0 GB, which the server refuses: the role could
    // not even be renamed.
    server = [{ ...limited(), egress_bytes_per_day: 100 }];
    await open();
    await type(field('Role name'), 'Contractors');
    await click(saveButton());
    expect(writes.map((w) => w.body)).toEqual([{ name: 'Contractors' }]);
  });

  it('active hours the form cannot read are left as they are', async () => {
    server = [contractor({ active_hours: 'not json' })];
    await open();
    await type(field('Role name'), 'Contractors');
    await click(saveButton());
    expect(writes.map((w) => w.body)).toEqual([{ name: 'Contractors' }]);
    expect(server[0].active_hours).toBe('not json');
  });

  it('a save without a change sends nothing and goes back to the roles', async () => {
    server = [limited()];
    await open();
    await click(saveButton());
    expect(writes).toEqual([]);
    expect(hrefs).toEqual(['/settings#roles']);
  });

  it('after a refusal the next save still sends the same change', async () => {
    const reason = "You can't grant permissions you don't hold yourself: create_share_links";
    outcomes = [refused(403, reason), refused(403, reason)];
    await open();
    await click(permission('Create share links'));
    await click(saveButton());
    expect(alertText()).toBe(reason);
    expect(hrefs).toEqual([]);
    await click(saveButton());
    expect(writes.map((w) => w.body)).toEqual([{ permissions: { create_share_links: true } }, { permissions: { create_share_links: true } }]);
  });

  it('a new role is still sent whole', async () => {
    await open('/role-create');
    await type(field('Role name'), 'Reviewer');
    await click(permission('Download files'));
    await click(buttons('Create role')[0]);
    expect(writes).toHaveLength(1);
    const { permissions, ...rest } = writes[0].body as { permissions: Record<string, boolean> };
    expect(rest).toEqual({
      workspace_id: 'ws1', name: 'Reviewer', allowed_ips: '', active_hours: null, requests_per_minute: null,
      egress_bytes_per_day: null, max_file_size_bytes: null, max_concurrent_transfers: null,
    });
    expect(permissions.download_files).toBe(true);
    expect(permissions.upload_files).toBe(false);
    expect(Object.keys(permissions).length).toBeGreaterThan(30);
  });
});

/**
 * The page can stay after a save: an upload is running and the person answers
 * "Leave site?" with no, the browser brings the page back as it was, or the
 * answer never came. The next save has to leave the server with what is on
 * screen, whatever became of the one before.
 */
describe('role editor: a second save on the same page', () => {
  const bodies = () => writes.map((w) => w.body);
  const hours = () => document.querySelector('[role="checkbox"]') as HTMLElement;

  it('sends a change that was taken back after it had been saved', async () => {
    const start = limited();
    const cases: [string, () => Promise<void>, () => Promise<void>, Record<string, unknown>, Record<string, unknown>][] = [
      ['a permission switched on', () => click(permission('Create share links')), () => click(permission('Create share links')), { permissions: { create_share_links: true } }, { permissions: { create_share_links: false } }],
      ['a permission switched off', () => click(permission('Delete any file')), () => click(permission('Delete any file')), { permissions: { delete_any_file: false } }, { permissions: { delete_any_file: true } }],
      ['the name', () => type(field('Role name'), 'Contractors'), () => type(field('Role name'), 'Contractor'), { name: 'Contractors' }, { name: 'Contractor' }],
      ['the address ranges', () => type(field('Allowed IP ranges'), ''), () => type(field('Allowed IP ranges'), '10.0.0.0/8'), { allowed_ips: '' }, { allowed_ips: '10.0.0.0/8' }],
      ['a limit', () => type(field('Requests per minute'), ''), () => type(field('Requests per minute'), '60'), { requests_per_minute: null }, { requests_per_minute: 60 }],
      ['the active hours', () => click(hours()), () => click(hours()), { active_hours: null }, { active_hours: { tz: 'Europe/Berlin', days: [1, 2, 5], from: '08:00', to: '16:00' } }],
    ];
    for (const [what, change, takeBack, first, second] of cases) {
      server = [limited()];
      writes = [];
      await open();
      await change();
      await click(saveButton());
      await takeBack();
      await click(saveButton());
      expect(bodies(), what).toEqual([first, second]);
      expect({ ...server[0], active_hours: null }, what).toEqual({ ...start, active_hours: null });
      act(() => root!.unmount());
      document.body.innerHTML = '';
    }
  });

  it('sends nothing when nothing changed since the save', async () => {
    await open();
    await click(permission('Create share links'));
    await click(saveButton());
    await click(saveButton());
    expect(bodies()).toEqual([{ permissions: { create_share_links: true } }]);
    expect(hrefs).toEqual(['/settings#roles', '/settings#roles']);
  });

  // Whether the server stored it or not: the page cannot know.
  const unanswered: [string, Outcome][] = [
    ['the answer was lost after it was stored', (store) => { store(); throw new TypeError('Failed to fetch'); }],
    ['the request never arrived', () => { throw new TypeError('Failed to fetch'); }],
    ['the server failed after it had stored it', (store) => { store(); throw answered(500, JSON.stringify({ ok: false, error: 'Internal error' })); }],
    ['a gateway answered with its own page', (store) => { store(); throw answered(502, '<html>Bad gateway</html>'); }],
    ['something between answered with a page of its own and a 4xx', (store) => { store(); throw answered(407, '<html>Sign in to the network</html>'); }],
    ['the answer could not be read', (store) => { store(); throw new SyntaxError('Unexpected end of JSON input'); }],
  ];

  it.each(unanswered)('sends what an unanswered save carried again, changed back or not: %s', async (_what, outcome) => {
    outcomes = [outcome];
    await open();
    await click(permission('Create share links'));
    await type(field('Allowed IP ranges'), '10.0.0.0/8');
    await click(saveButton());
    expect(alertText()).toBeTruthy();
    expect(hrefs).toEqual([]);
    // Only one of the two is taken back.
    await click(permission('Create share links'));
    await click(saveButton());
    expect(bodies()).toEqual([
      { permissions: { create_share_links: true }, allowed_ips: '10.0.0.0/8' },
      { permissions: { create_share_links: false }, allowed_ips: '10.0.0.0/8' },
    ]);
    expect(server[0]).toMatchObject({ allowed_ips: '10.0.0.0/8', permissions: { create_share_links: false } });
    expect(hrefs).toEqual(['/settings#roles']);
    // Answered now, so there is nothing left to repeat.
    await click(saveButton());
    expect(bodies()).toHaveLength(2);
  });

  it('repeats only the switch that was sent, so a colleague keeps theirs', async () => {
    outcomes = [unanswered[0][1]];
    await open();
    await click(permission('Create share links'));
    await click(saveButton());
    // Meanwhile, elsewhere: deleting is taken away.
    server[0].permissions.delete_any_file = false;
    await click(permission('Create share links'));
    await click(saveButton());
    expect(bodies().at(-1)).toEqual({ permissions: { create_share_links: false } });
    expect(server[0].permissions).toMatchObject({ create_share_links: false, delete_any_file: false });
  });

  it('a refusal stored nothing: what is taken back afterwards is no change', async () => {
    outcomes = [refused(403, "You can't grant permissions you don't hold yourself: create_share_links")];
    await open();
    await click(permission('Create share links'));
    await click(saveButton());
    await click(permission('Create share links'));
    await click(saveButton());
    expect(bodies()).toEqual([{ permissions: { create_share_links: true } }]);
    expect(hrefs).toEqual(['/settings#roles']);
  });

  it('a refusal does not settle an earlier save that is still open', async () => {
    outcomes = [unanswered[0][1], refused(400, 'Invalid IP range')];
    await open();
    await click(permission('Create share links'));
    await click(saveButton());
    await type(field('Allowed IP ranges'), 'nonsense');
    await click(saveButton());
    await type(field('Allowed IP ranges'), '');
    await click(permission('Create share links'));
    await click(saveButton());
    expect(bodies()).toEqual([
      { permissions: { create_share_links: true } },
      { permissions: { create_share_links: true }, allowed_ips: 'nonsense' },
      { permissions: { create_share_links: false } },
    ]);
    expect(server[0].permissions.create_share_links).toBe(false);
  });

  it('what is changed while a save is running goes into the next one', async () => {
    let answer: () => void = () => {};
    outcomes = [(store) => new Promise((r) => { answer = () => { store(); r({ ok: true }); }; })];
    await open();
    await click(permission('Create share links'));
    await click(saveButton());
    await click(permission('Create share links'));
    await act(async () => { answer(); });
    await flush();
    await click(saveButton());
    expect(bodies()).toEqual([{ permissions: { create_share_links: true } }, { permissions: { create_share_links: false } }]);
  });
});

describe('role editor: moving on to another role', () => {
  const two = () => [contractor(), contractor({ id: 'role_y', name: 'Agency', permissions: { upload_files: false, download_files: true, delete_any_file: false, create_share_links: false } })];
  const goTo = (text: string) => click([...document.querySelectorAll('a')].find((a) => a.textContent === text)!);

  it('leaves an open save and its error behind', async () => {
    server = two();
    outcomes = [(store) => { store(); throw answered(500, JSON.stringify({ ok: false, error: "You can't grant permissions you don't hold yourself: upload_files" })); }];
    await open();
    await click(permission('Create share links'));
    await click(saveButton());
    expect(alertText()).toBeTruthy();

    await goTo('go to y');
    expect(field('Role name').value).toBe('Agency');
    expect(alertText()).toBeUndefined();
    expect(document.body.textContent).not.toContain('The server refused this grant');
    await click(saveButton());
    expect(writes).toHaveLength(1);

    // Back on the first role the form is filled from what the server holds now.
    await goTo('go to x');
    await click(permission('Create share links'));
    await click(saveButton());
    expect(writes[1]).toEqual({ method: 'PUT', path: '/api/roles/role_x', body: { permissions: { create_share_links: false } } });
    expect(server[0].permissions.create_share_links).toBe(false);
  });

  it('an answer that comes late changes nothing on the role that is open by then', async () => {
    server = two();
    let answer: () => void = () => {};
    outcomes = [(store) => new Promise((r) => { answer = () => { store(); r({ ok: true }); }; })];
    await open();
    await click(permission('Create share links'));
    await click(saveButton());
    await goTo('go to y');
    await act(async () => { answer(); });
    await flush();

    // Still here, with the second role to edit.
    expect(toasts).toEqual([{ kind: 'success', title: 'Role updated', body: 'Contractor: The role and its permissions have been saved.' }]);
    expect(hrefs).toEqual([]);
    expect(field('Role name').value).toBe('Agency');
    expect(saveButton().disabled).toBe(false);
    await click(permission('Upload files'));
    await click(saveButton());
    expect(writes.at(-1)).toEqual({ method: 'PUT', path: '/api/roles/role_y', body: { permissions: { upload_files: true } } });
  });

  it('a save that is refused late is told in a toast, not as an error of the role that is open by then', async () => {
    server = two();
    const reason = "You can't grant permissions you don't hold yourself: upload_files";
    let answer: () => void = () => {};
    outcomes = [() => new Promise((_, reject) => { answer = () => reject(answered(403, JSON.stringify({ ok: false, error: reason }))); })];
    await open();
    await click(permission('Create share links'));
    await click(saveButton());
    await goTo('go to y');
    await act(async () => { answer(); });
    await flush();

    expect(toasts).toEqual([{ kind: 'error', title: 'Save failed', body: `Contractor: ${reason}` }]);
    expect(alertText()).toBeUndefined();
    expect(document.body.textContent).not.toContain('The server refused this grant');
    expect(saveButton().disabled).toBe(false);
  });

  it.each<[string, (settle: { resolve: (v: unknown) => void; reject: (e: Error) => void }) => void]>([
    ['is accepted', ({ resolve }) => resolve({ ok: true })],
    ['gets no answer', ({ reject }) => reject(new TypeError('Failed to fetch'))],
    ['is answered with a server error', ({ reject }) => reject(answered(500, JSON.stringify({ ok: false, error: 'Internal error' })))],
  ])('the same role, opened again while its save is running and %s, shows what is stored then', async (_, end) => {
    server = two();
    let finish: () => void = () => {};
    outcomes = [(store) => new Promise((resolve, reject) => { finish = () => { store(); end({ resolve, reject }); }; })];
    await open();
    await click(permission('Create share links'));
    await click(saveButton());
    await goTo('go to y');
    await goTo('go to x');
    // Not known yet, so there is nothing to edit or save.
    expect(saveButton().disabled).toBe(true);
    await act(async () => { finish(); });
    await flush();

    expect(server[0].permissions.create_share_links).toBe(true);
    expect(saveButton().disabled).toBe(false);
    await click(permission('Create share links'));
    await click(saveButton());
    expect(writes.at(-1)).toEqual({ method: 'PUT', path: '/api/roles/role_x', body: { permissions: { create_share_links: false } } });
    expect(server[0].permissions.create_share_links).toBe(false);
  });

  it('also when the page itself was left in between', async () => {
    server = two();
    let finish: () => void = () => {};
    outcomes = [(store) => new Promise((r) => { finish = () => { store(); r({ ok: true }); }; })];
    await open();
    await click(permission('Create share links'));
    await click(saveButton());
    act(() => root!.unmount());
    document.body.innerHTML = '';
    await open();
    expect(saveButton().disabled).toBe(true);
    await act(async () => { finish(); });
    await flush();
    await click(permission('Create share links'));
    await click(saveButton());
    expect(writes.at(-1)!.body).toEqual({ permissions: { create_share_links: false } });
  });

  it('the list below shows what a late save has stored', async () => {
    server = two();
    let finish: () => void = () => {};
    outcomes = [(store) => new Promise((r) => { finish = () => { store(); r({ ok: true }); }; })];
    await open();
    await type(field('Role name'), 'Freelancer');
    await click(saveButton());
    await goTo('go to y');
    await type(field('Role name'), 'Agencies');
    expect(document.body.textContent).toContain('Contractor');
    await act(async () => { finish(); });
    await flush();
    expect(document.body.textContent).toContain('Freelancer');
    expect(document.body.textContent).not.toContain('Contractor');
    expect(toasts[0].body).toBe('Freelancer: The role and its permissions have been saved.');
    // What is typed for the role on screen stays.
    expect(field('Role name').value).toBe('Agencies');
  });

  it('a new role starts empty, not as the role that was open before', async () => {
    server = two();
    await open();
    await goTo('go to new');
    expect(document.body.textContent).toContain('Create custom role');
    expect(field('Role name').value).toBe('');
    await type(field('Role name'), 'Reviewer');
    await click(buttons('Create role')[0]);
    expect(writes).toHaveLength(1);
    expect(Object.values((writes[0].body as { permissions: Record<string, boolean> }).permissions).some(Boolean)).toBe(false);
  });
});

describe('role editor: nothing to save before the role is there', () => {
  it('Save and the fields wait for the role', async () => {
    let answer: (v: unknown) => void = () => {};
    list = () => new Promise((r) => { answer = r; });
    await open();
    expect(saveButton().disabled).toBe(true);
    expect(field('Role name').disabled).toBe(true);
    expect(permission('Upload files').disabled).toBe(true);
    await click(saveButton());
    expect(writes).toEqual([]);

    await act(async () => { answer({ ok: true, roles: server }); });
    await flush();
    expect(saveButton().disabled).toBe(false);
    expect(field('Role name').disabled).toBe(false);
    expect(field('Role name').value).toBe('Contractor');
    expect(permission('Upload files').disabled).toBe(false);
  });

  it('a failed load shows the error, nothing can be saved, and Try again loads the role', async () => {
    list = () => { throw new ApiError(500, JSON.stringify({ ok: false, error: 'Database is busy' })); };
    await open();
    // Whatever Save is on offer, pressing it must not write an empty role.
    for (const b of buttons('Save changes')) { await type(field('Role name'), 'Contractor'); await click(b); }
    expect(writes).toEqual([]);
    expect(errorState()?.textContent ?? '').toContain('Database is busy');
    expect(document.querySelector('input')).toBeNull();

    list = null;
    await click(buttons('Try again')[0]);
    expect(errorState()).toBeNull();
    expect(field('Role name').value).toBe('Contractor');
    // The list below the form comes from the same request, so it failed as well.
    expect(document.body.textContent).toContain('Existing roles · 1');
    await type(field('Role name'), 'Contractors');
    await click(saveButton());
    expect(writes.map((w) => w.body)).toEqual([{ name: 'Contractors' }]);
  });

  it('an answer without the role is a failed load too, when viewing as well', async () => {
    server = [contractor({ id: 'role_other' })];
    await open();
    expect(errorState()).not.toBeNull();
    expect(saveButton()).toBeUndefined();
    act(() => root!.unmount());
    document.body.innerHTML = '';

    // Every permission would read "Disabled" for a role that has some.
    await open('/role-create?view=role_x');
    expect(errorState()).not.toBeNull();
    expect(document.body.textContent).not.toContain('Disabled');
  });

  it('a refused list is a failed load', async () => {
    list = () => ({ ok: false, error: 'Not a member' });
    await open();
    expect(errorState()?.textContent ?? '').toContain('Not a member');
    expect(saveButton()).toBeUndefined();
  });

  it('moving on to another role waits for that role, whichever answer comes last', async () => {
    server = [contractor(), contractor({ id: 'role_y', name: 'Agency', permissions: { upload_files: false, download_files: true, delete_any_file: false, create_share_links: false } })];
    await open();
    expect(field('Role name').value).toBe('Contractor');

    const answers: ((v: unknown) => void)[] = [];
    list = () => new Promise((r) => { answers.push(r); });
    await click([...document.querySelectorAll('a')].find((a) => a.textContent === 'go to y')!);
    // Still showing the first role: a save here would write it onto the second.
    expect(saveButton().disabled).toBe(true);
    await click(saveButton());
    expect(writes).toEqual([]);

    await act(async () => { answers.forEach((a) => a({ ok: true, roles: structuredClone(server) })); });
    await flush();
    expect(field('Role name').value).toBe('Agency');
    await click(permission('Upload files'));
    await click(saveButton());
    expect(writes).toEqual([{ method: 'PUT', path: '/api/roles/role_y', body: { permissions: { upload_files: true } } }]);
  });
});
