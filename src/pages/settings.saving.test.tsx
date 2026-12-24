// What Settings shows while and after a save: a switch only stays where the
// server accepted it, each control waits for its own save, and a refusal is
// never reported as done.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  fetch: vi.fn(),
}));
vi.mock('@/lib/toast', async (orig) => ({ ...(await orig<typeof import('@/lib/toast')>()), toast: h.toast }));

const { default: SettingsPage } = await import('./settings');
const { useWorkspace } = await import('@/stores/workspace');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollIntoView = () => {};
});

const ALLOWED = [
  'access_settings', 'manage_settings', 'change_workspace_name', 'change_workspace_icon', 'change_max_file_size',
  'change_storage_per_member', 'change_total_storage_cap', 'change_max_concurrent_uploads',
  'change_allowed_file_types', 'change_blocked_file_types',
];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
let permissions: Record<string, boolean>;
let workspace: Record<string, unknown>;
/** What the server has stored for ws1 where it differs from the defaults below. */
let stored: Record<string, unknown>;
/** The rules of ws2, the other workspace: everything ws1 leaves off is on there. */
const OTHER = { id: 'ws2', name: 'Beta', icon_initials: 'BE', icon_color: '#b91c1c', icon_image_url: null, default_region: 'eu-central-2', plan: 'pro' };
/** Answers the writes of one test; the default accepts everything. */
let write: (path: string, init: RequestInit) => Promise<Response>;

let root: Root | null = null;
let container: HTMLDivElement;
beforeEach(() => {
  useWorkspace.setState({ activeId: 'ws1' });
  permissions = Object.fromEntries(ALLOWED.map((p) => [p, true]));
  workspace = { id: 'ws1', name: 'Acme', icon_initials: 'AC', icon_color: '#0e7490', icon_image_url: null, default_region: 'eu-central-2', plan: 'pro' };
  stored = {};
  write = async () => json({ ok: true });
  for (const f of Object.values(h.toast)) f.mockReset();
  h.fetch.mockReset();
  h.fetch.mockImplementation(async (url: string, init: RequestInit = {}) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, '');
    if (init.method && init.method !== 'GET') return write(path, init);
    if (path === '/api/workspaces/ws1' || path === '/api/workspaces/ws2') {
      const other = path.endsWith('ws2');
      return json({
        ok: true, workspace: other ? OTHER : workspace, is_owner: true, plan: 'pro', plan_limits: { storage_gb: 100 },
        settings: {
          max_file_size_gb: other ? 50 : 5, max_storage_per_member_gb: null, max_total_storage_gb: null, max_concurrent_uploads: 20,
          allowed_extensions: null, blocked_extensions: null, ip_allowlist: null, ip_blocklist: null, country_allowlist: null,
          country_blocklist: null, allowed_email_domains: null, available_regions: null, session_timeout_minutes: 30,
          download_rate_limit: 100, disable_share_links: other ? 1 : 0, force_share_password: 0, share_max_expiry_days: null,
          default_share_expiry_days: null, require_2fa: other ? 1 : 0, disable_password_login: 0, record_upload_origin: 1,
          notify_on_upload: 0, auto_share_link: 0, download_tracking: 0, ...(other ? {} : stored),
        },
      });
    }
    if (path.startsWith('/api/me/permissions')) {
      return json({ ok: true, user_id: 'u1', role_id: 'r1', role_name: 'Admin', is_builtin: true, root_folder_id: null, root_folder_name: null, permissions });
    }
    if (path.startsWith('/api/roles')) return json({ ok: true, roles: [] });
    if (path.startsWith('/api/team')) return json({ ok: true, members: [] });
    return json({ ok: true });
  });
  vi.stubGlobal('fetch', h.fetch);
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  vi.unstubAllGlobals();
});

const flush = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(<QueryClientProvider client={qc}><MemoryRouter><SettingsPage /></MemoryRouter></QueryClientProvider>);
  });
  await flush();
}
const labelled = <E extends HTMLElement>(selector: string, label: string) => {
  const found = [...container.querySelectorAll<E>(selector)].find((x) => document.getElementById(x.getAttribute('aria-labelledby') ?? '')?.textContent === label);
  if (!found) throw new Error(`no ${selector} named "${label}"`);
  return found;
};
const sw = (label: string) => labelled<HTMLButtonElement>('[role=switch]', label);
const isOn = (label: string) => sw(label).getAttribute('aria-checked') === 'true';
const input = (label: string) => labelled<HTMLInputElement>('input', label);
/** The Save button in the row with this title. */
const save = (label: string) => {
  const row = [...container.querySelectorAll('div.py-4')].find((r) => r.querySelector('p')?.textContent === label);
  const b = [...(row?.querySelectorAll('button') ?? [])].find((x) => x.textContent?.trim() === 'Save');
  if (!b) throw new Error(`no Save for "${label}"`);
  return b;
};
const click = async (b: HTMLElement) => { await act(async () => { b.click(); }); await flush(); };
const writes = () => h.fetch.mock.calls.filter(([, init]) => init?.method && init.method !== 'GET')
  .map(([url, init]) => [init.method, String(url).replace(/^https?:\/\/[^/]+/, ''), init.body ? JSON.parse(init.body as string) : undefined]);
const deferred = () => {
  let resolve!: (r: Response) => void;
  const promise = new Promise<Response>((r) => { resolve = r; });
  return { promise, resolve };
};

const TWO_FA = 'Require two-factor sign-in';
const NO_LINKS = 'Disable public share links';

describe('Settings: a security switch', () => {
  it('stays on once the server accepted it', async () => {
    await mount();
    await click(sw(TWO_FA));
    expect(writes()).toEqual([['PUT', '/api/workspaces/ws1/settings', { require_2fa: 1 }]]);
    expect(isOn(TWO_FA)).toBe(true);
    expect(h.toast.success).toHaveBeenCalledTimes(1);
  });

  it('goes back when the server refuses, and the reason is shown', async () => {
    write = async () => json({ ok: false, error: 'Turn on two-factor authentication on your own account before requiring it for this workspace' }, 400);
    await mount();
    await click(sw(TWO_FA));
    expect(isOn(TWO_FA)).toBe(false);
    expect(h.toast.success).not.toHaveBeenCalled();
    expect(String(h.toast.error.mock.calls[0][1])).toContain('Turn on two-factor authentication on your own account');
  });

  it('goes back when the server cannot be reached', async () => {
    write = async () => { throw new TypeError('Failed to fetch'); };
    await mount();
    await click(sw('Record upload-origin location'));
    expect(isOn('Record upload-origin location')).toBe(true);
    expect(h.toast.error).toHaveBeenCalledTimes(1);
  });

  /** The server stores the value, but the page never hears about it. */
  const storesButAnswerIsLost = (answer: () => Response) => async (_path: string, init: RequestInit) => {
    Object.assign(stored, JSON.parse(init.body as string));
    return answer();
  };

  for (const [what, answer] of [
    ['the connection broke', () => { throw new TypeError('Failed to fetch'); }],
    ['the server failed after the write', () => json({ ok: false, error: 'Something went wrong' }, 500)],
    ['a gateway gave up waiting', () => new Response('<html>timeout</html>', { status: 504 })],
  ] as [string, () => Response][]) {
    it(`shows what the server stored when ${what}`, async () => {
      stored = { require_2fa: 1 };
      write = storesButAnswerIsLost(answer);
      await mount();
      expect(isOn(TWO_FA)).toBe(true);
      await click(sw(TWO_FA));
      expect(isOn(TWO_FA)).toBe(false);
      expect(h.toast.error).not.toHaveBeenCalled();
      expect(h.toast.success).toHaveBeenCalledTimes(1);
      // It works on from there.
      write = async () => json({ ok: true });
      await click(sw(TWO_FA));
      expect(writes().map((w) => w[2])).toEqual([{ require_2fa: 0 }, { require_2fa: 1 }]);
      expect(isOn(TWO_FA)).toBe(true);
    });
  }

  it('never looks on while the outcome is not known, and can be read again when the server stays silent', async () => {
    stored = { require_2fa: 1 };
    const read = deferred();
    let down = false;
    const answer = h.fetch.getMockImplementation()!;
    h.fetch.mockImplementation(async (url: string, init: RequestInit = {}) => {
      if (down && String(url).endsWith('/api/workspaces/ws1') && !init.method) return read.promise;
      return answer(url, init);
    });
    write = async () => { down = true; throw new TypeError('Failed to fetch'); };
    await mount();
    await click(sw(NO_LINKS));
    expect(isOn(NO_LINKS)).toBe(false);
    expect(sw(NO_LINKS).getAttribute('aria-disabled')).toBe('true');
    expect(isOn(TWO_FA)).toBe(true);
    await act(async () => { read.resolve(json({ ok: false, error: 'Down' }, 503)); });
    await flush();
    // Neither on nor off is claimed.
    expect(() => sw(NO_LINKS)).toThrow();
    expect(h.toast.error).toHaveBeenCalledTimes(1);
    expect(String(h.toast.error.mock.calls[0][1])).toBe('Could not reach the server. Please try again.');
    down = false;
    stored.disable_share_links = 1;
    const again = [...container.querySelectorAll<HTMLButtonElement>('button')].filter((b) => b.textContent?.trim() === 'Try again');
    expect(again).toHaveLength(1);
    await click(again[0]);
    expect(isOn(NO_LINKS)).toBe(true);
  });

  it('is left out when the server did not send the rule', async () => {
    stored = { require_2fa: undefined, record_upload_origin: undefined };
    await mount();
    expect(() => sw(TWO_FA)).toThrow();
    expect(() => sw('Record upload-origin location')).toThrow();
    expect(isOn(NO_LINKS)).toBe(false);
  });

  it('takes no second click while its save runs, and keeps the keyboard focus', async () => {
    const slow = deferred();
    write = () => slow.promise;
    await mount();
    sw(TWO_FA).focus();
    await click(sw(TWO_FA));
    await click(sw(TWO_FA));
    expect(writes()).toHaveLength(1);
    expect(sw(TWO_FA).getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(sw(TWO_FA));
    await act(async () => { slow.resolve(json({ ok: true })); });
    await flush();
    expect(sw(TWO_FA).getAttribute('aria-disabled')).toBeNull();
    expect(isOn(TWO_FA)).toBe(true);
  });

  it('does not take another switch with it when it fails', async () => {
    const first = deferred();
    const second = deferred();
    write = (_path, init) => ('require_2fa' in JSON.parse(init.body as string) ? first.promise : second.promise);
    await mount();
    await click(sw(TWO_FA));
    await click(sw(NO_LINKS));
    await act(async () => { first.resolve(json({ ok: false, error: 'No' }, 400)); });
    await flush();
    expect(isOn(TWO_FA)).toBe(false);
    // The second save still runs: its switch must not be unlocked by the first one's end.
    await click(sw(NO_LINKS));
    expect(writes()).toHaveLength(2);
    await act(async () => { second.resolve(json({ ok: true })); });
    await flush();
    expect(isOn(NO_LINKS)).toBe(true);
  });
});

describe('Settings: a Save button', () => {
  for (const label of ['Session timeout', 'Share link max expiry', 'Default share link expiry', 'Download rate limit']) {
    it(`shows that it is working: ${label}`, async () => {
      const slow = deferred();
      write = () => slow.promise;
      await mount();
      await click(save(label));
      expect(save(label).querySelector('.animate-spin')).toBeTruthy();
      expect(save(label).disabled).toBe(true);
      await act(async () => { slow.resolve(json({ ok: true })); });
      await flush();
      expect(save(label).querySelector('.animate-spin')).toBeNull();
      expect(save(label).disabled).toBe(false);
    });
  }

  it('is off with the reason for a role that may not change the security settings', async () => {
    permissions = { access_settings: true, manage_settings: false };
    await mount();
    for (const label of ['Session timeout', 'Share link max expiry', 'Default share link expiry', 'Download rate limit']) {
      expect(save(label).disabled, label).toBe(true);
      expect(save(label).parentElement?.getAttribute('title') ?? '', label).toMatch(/permission to change/i);
    }
  });

  it('does not take text that is no number for "no limit"', async () => {
    await mount();
    for (const label of ['Max upload file size', 'Download rate limit']) {
      const el = input(label);
      // What a browser reports for "10e": an empty value, and only validity tells.
      Object.defineProperty(el, 'validity', { configurable: true, value: { badInput: true, valid: false } });
      el.reportValidity = vi.fn(() => false);
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, '');
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await click(save(label));
      expect(el.reportValidity, label).toHaveBeenCalled();
    }
    expect(writes()).toEqual([]);
  });

  it('saves an emptied number field as no limit', async () => {
    await mount();
    for (const label of ['Max upload file size', 'Download rate limit']) {
      const el = input(label);
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, '');
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await click(save(label));
    }
    expect(writes().map((w) => w[2])).toEqual([{ max_file_size_gb: null }, { download_rate_limit: null }]);
  });
});

describe('Settings: another workspace is opened while the page is open', () => {
  it('shows its values and saves nothing of the first one into it', async () => {
    const answered = deferred();
    const answer = h.fetch.getMockImplementation()!;
    h.fetch.mockImplementation(async (url: string, init: RequestInit = {}) => {
      if (String(url).endsWith('/api/workspaces/ws2') && !init.method) await answered.promise;
      return answer(url, init);
    });
    await mount();
    expect(input('Workspace name').value).toBe('Acme');
    await act(async () => { useWorkspace.setState({ activeId: 'ws2' }); });
    await flush();
    // Until the other workspace has answered there is nothing to press.
    expect(container.querySelectorAll('input, button')).toHaveLength(0);
    await act(async () => { answered.resolve(json({})); });
    await flush();
    expect(input('Workspace name').value).toBe('Beta');
    expect(input('Max upload file size').value).toBe('50');
    expect([isOn(TWO_FA), isOn(NO_LINKS)]).toEqual([true, true]);
    await click(save('Workspace name'));
    await click(sw(NO_LINKS));
    expect(writes()).toEqual([
      ['PUT', '/api/workspaces/ws2', { name: 'Beta' }],
      ['PUT', '/api/workspaces/ws2/settings', { disable_share_links: 0 }],
    ]);
  });
});

describe('Settings: initials and colour share one Save', () => {
  const swatch = () => container.querySelector<HTMLButtonElement>('[role=radio][aria-checked=false]')!;
  const type = (el: HTMLInputElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });

  it('sends the changed one only', async () => {
    await mount();
    await type(input('Workspace icon'), 'xy');
    await click(save('Workspace icon'));
    expect(writes().map((w) => w[2])).toEqual([{ icon_initials: 'XY' }]);
  });

  it('sends a new colour without the initials', async () => {
    await mount();
    await click(swatch());
    await click(save('Workspace icon'));
    expect(writes().map((w) => Object.keys(w[2] as object))).toEqual([['icon_color']]);
  });

  const server = () => { write = async (_p, init) => { Object.assign(workspace, JSON.parse(init.body as string)); return json({ ok: true }); }; };

  it('never sends back a colour that somebody else replaced meanwhile', async () => {
    server();
    await mount();
    workspace = { ...workspace, icon_color: '#b91c1c' };
    await type(input('Workspace icon'), 'xy');
    await click(save('Workspace icon'));
    await type(input('Workspace icon'), 'xz');
    await click(save('Workspace icon'));
    expect(writes().map((w) => w[2])).toEqual([{ icon_initials: 'XY' }, { icon_initials: 'XZ' }]);
    expect(workspace.icon_color).toBe('#b91c1c');
    expect(input('Workspace icon').value).toBe('XZ');
  });

  it('sends nothing when nothing was picked, and shows what the server has', async () => {
    await mount();
    workspace = { ...workspace, icon_initials: 'ZZ', icon_color: '#b91c1c' };
    await click(save('Workspace icon'));
    expect(writes()).toEqual([]);
    expect(input('Workspace icon').value).toBe('ZZ');
  });

  it('keeps a picked colour that was not saved while the initials are read again', async () => {
    write = async () => json({ ok: false, error: 'No' }, 400);
    await mount();
    await click(swatch());
    await click(save('Workspace icon'));
    server();
    await type(input('Workspace name'), 'Acme 2');
    await click(save('Workspace name'));
    await click(save('Workspace icon'));
    expect(writes().map((w) => Object.keys(w[2] as object))).toEqual([['icon_color'], ['name'], ['icon_color']]);
  });

  it('keeps what was typed back to the old value while the save ran', async () => {
    const slow = deferred();
    write = async (_p, init) => { await slow.promise; Object.assign(workspace, JSON.parse(init.body as string)); return json({ ok: true }); };
    await mount();
    await type(input('Workspace icon'), 'xy');
    await click(save('Workspace icon'));
    await type(input('Workspace icon'), 'ac');
    await act(async () => { slow.resolve(json({})); });
    await flush();
    expect(input('Workspace icon').value).toBe('AC');
    await click(save('Workspace icon'));
    expect(writes().map((w) => w[2])).toEqual([{ icon_initials: 'XY' }, { icon_initials: 'AC' }]);
  });

  it('takes back a change that was undone', async () => {
    await mount();
    await type(input('Workspace icon'), 'xy');
    await type(input('Workspace icon'), 'ac');
    await click(save('Workspace icon'));
    expect(writes()).toEqual([]);
  });

  it('sends both when both were changed', async () => {
    await mount();
    await type(input('Workspace icon'), 'xy');
    await click(swatch());
    await click(save('Workspace icon'));
    expect(writes().map((w) => Object.keys(w[2] as object))).toEqual([['icon_initials', 'icon_color']]);
  });
});

describe('Settings: removing the workspace icon', () => {
  const remove = () => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Remove')!;
  beforeEach(() => { workspace.icon_image_url = 'workspace-icons/ws1/icon.png'; });

  it('says so when the server refuses, and keeps the picture', async () => {
    write = async () => json({ ok: false, error: "You don't have permission" }, 403);
    await mount();
    await click(remove());
    expect(writes()).toEqual([['DELETE', '/api/workspaces/ws1/icon', undefined]]);
    expect(h.toast.success).not.toHaveBeenCalled();
    expect(h.toast.error.mock.calls).toEqual([["Couldn't remove icon", "You don't have permission"]]);
    expect(remove()).toBeTruthy();
  });

  it('removes it when the server did', async () => {
    write = async () => { workspace.icon_image_url = null; return json({ ok: true }); };
    await mount();
    await click(remove());
    expect(h.toast.error).not.toHaveBeenCalled();
    expect(remove()).toBeUndefined();
  });
});
