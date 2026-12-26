import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => ({
  ApiError: (await importOriginal<typeof import('@/api/client')>()).ApiError,
  API_BASE: '',
  api: (...args: unknown[]) => apiMock(...args),
}));

// The install step and the new-key dialog read OBSIDIAN_PLUGIN_LISTED as they
// render. A getter over the real module lets this file render both states; the
// shipped value is compared with the marketing site in src/lib/integrations.test.ts.
const plugin = vi.hoisted(() => ({ listed: false }));
vi.mock('@/lib/integrations', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/integrations')>();
  return { ...real, get OBSIDIAN_PLUGIN_LISTED() { return plugin.listed; } };
});

import { ApiError } from '@/api/client';
import { OBSIDIAN_PLUGIN_URL } from '@/lib/integrations';
import { toast } from '@/lib/toast';
import { useSession, type SessionWorkspace } from '@/stores/session';
const { default: ObsidianSetup, isObsidianKey } = await import('./obsidian');

// The dialog tests click through two or three renders each. On a busy
// runner one can pass the 5 s default and spill into the next test's DOM.
vi.setConfig({ testTimeout: 15_000 });

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  document.body.innerHTML = '';
  root = null;
  container = null;
  plugin.listed = false;
  useSession.setState({ workspaces: null });
  vi.restoreAllMocks();
});

const NOW = Math.floor(Date.now() / 1000);
const HOURS = JSON.stringify({ tz: 'UTC', days: [1, 2, 3, 4, 5], from: '09:00', to: '17:00' });
const key = (id: string, over: Record<string, unknown> = {}) => ({
  id, name: 'Obsidian', scope: 'full', key_prefix: 'abcd1234', created_at: NOW - 86400, last_used_at: NOW - 7200,
  expires_at: null, s3_access_key_id: null, surfaces: null, workspace_id: null, root_folder_id: null,
  allowed_ips: null, active_hours: null, ...over,
});
/** A workspace in the session store's list only: the page's own GET /api/workspaces lists Studio and Home. */
const ARCHIVE: SessionWorkspace = {
  id: 'ws_9', name: 'Archive', slug: 'archive', icon_initials: 'A', icon_color: '#000', icon_image_url: null, owner_id: 'u1', role_id: 'r',
};

/**
 * A small fake of the endpoints the page calls. A created key joins the next
 * list and a revoked one leaves it; a revoke answers with how many share links
 * went with the key, as DELETE /api/me/api-keys/:id does, and with a 404 for a
 * key that is not there. `revokeElsewhere` revokes a key the way another tab or
 * device does: it leaves the list without the page knowing. `holdListLoads`
 * leaves the key list loads from then on unanswered until the function it
 * returns is called.
 */
function route(opts: {
  keys?: ReturnType<typeof key>[]; keysError?: unknown; createError?: unknown; workspacesError?: unknown;
  revokeError?: unknown; linksRevoked?: number;
}) {
  let keys = [...(opts.keys ?? [])];
  let held: Promise<void> | null = null;
  apiMock.mockImplementation(async (path: string, init?: { method?: string; body?: string }) => {
    if (path === '/api/me/api-keys' && (!init || !init.method)) {
      if (held) await held;
      if (opts.keysError) throw opts.keysError;
      return { keys };
    }
    if (path === '/api/me/api-keys' && init?.method === 'POST') {
      if (opts.createError) throw opts.createError;
      const body = JSON.parse(init.body ?? '{}') as { name: string; scope: string; workspace_id?: string };
      keys = [key(`new${keys.length}`, {
        name: body.name, scope: body.scope, workspace_id: body.workspace_id ?? null, created_at: NOW, last_used_at: null,
      }), ...keys];
      return { key: { plain_key: 'dos_live_secret_value' } };
    }
    if (path === '/api/workspaces') {
      if (opts.workspacesError) throw opts.workspacesError;
      return { workspaces: [{ id: 'ws_1', name: 'Studio' }, { id: 'ws_2', name: 'Home' }] };
    }
    const revoke = path.match(/^\/api\/me\/api-keys\/([^/]+)$/);
    if (revoke && init?.method === 'DELETE') {
      if (opts.revokeError) throw opts.revokeError;
      const id = decodeURIComponent(revoke[1]);
      if (!keys.some((k) => k.id === id)) throw new ApiError(404, JSON.stringify({ ok: false, error: 'API key not found' }));
      keys = keys.filter((k) => k.id !== id);
      return { ok: true, links_revoked: opts.linksRevoked ?? 0 };
    }
    throw new Error('unexpected ' + path);
  });
  return {
    revokeElsewhere(id: string) { keys = keys.filter((k) => k.id !== id); },
    holdListLoads() {
      let release = () => {};
      held = new Promise<void>((resolve) => { release = () => resolve(); });
      return () => { held = null; release(); };
    },
  };
}

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

async function render() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<MemoryRouter><ObsidianSetup /></MemoryRouter>);
  });
  await flush();
}

const text = () => document.body.textContent ?? '';
const rows = () => [...container!.querySelectorAll('[data-testid="obsidian-key-row"]')] as HTMLElement[];
const button = (label: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;
const plainKey = () => document.querySelector('[data-testid="obsidian-plain-key"]');
const posts = () => apiMock.mock.calls.filter(([, init]) => init?.method === 'POST');
const listLoads = () => apiMock.mock.calls.filter(([path, init]) => path === '/api/me/api-keys' && !init?.method).length;
/** The Status cell of the row whose key has exactly this name. */
const statusOf = (name: string) => {
  const row = rows().find((r) => r.querySelector('td div.font-medium')?.textContent === name);
  expect(row, `a row for ${name}`).toBeTruthy();
  return row!.querySelectorAll('td')[3];
};
const setupCard = () => [...container!.querySelectorAll('section')].find((s) => s.querySelector('h3')) as HTMLElement;

const CREATE_STEP = 'Create a key above. In Obsidian, open Settings, then dosya, and paste it under API key.';
const PASTE_STEP = 'In Obsidian, open Settings, then dosya, and paste your Obsidian key under API key. If you no longer have it, create a new one above.';
const KEEP_IT = 'Keep it somewhere safe, for example in a password manager. You need the same key on your other devices.';
const WORKSPACES_MISSING = 'Your workspaces did not load, so this key will reach every workspace. Reload the page to limit it to one.';

async function openCreateDialog() {
  const open = button('Create a key for Obsidian') ?? button('New key');
  await act(async () => { open!.click(); });
}

const reachPicker = () => [...document.querySelectorAll('button')].find((b) => b.getAttribute('role') === 'combobox') as HTMLButtonElement;

/** Opens the reach picker in the create dialog and reads its options. */
async function reachOptions() {
  const trigger = reachPicker();
  await act(async () => { trigger.click(); await Promise.resolve(); });
  return [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent?.trim());
}

/** Presses Revoke in the "Are you sure?" dialog. */
async function confirmRevoke(dialog: HTMLElement) {
  const confirm = [...dialog.querySelectorAll('button')].filter((b) => b.textContent?.trim() === 'Revoke').pop()!;
  await act(async () => { confirm.click(); });
  await flush();
  return confirm;
}

async function createKey() {
  await act(async () => { button('Create key')!.click(); });
  await flush();
}

/** Opens the row menu of the key created at that time ago, then its Revoke item. */
async function askToRevoke(created: string) {
  await act(async () => {
    (container!.querySelector(`button[aria-label="Actions for Obsidian, created ${created}"]`) as HTMLElement).click();
  });
  const revokeItem = [...document.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent?.includes('Revoke')) as HTMLElement;
  await act(async () => { revokeItem.click(); });
  return document.querySelector('[role="dialog"]') as HTMLElement;
}

beforeEach(() => { apiMock.mockReset(); });

describe('ObsidianSetup', () => {
  it('shows the empty state with a create button and the four steps in order', async () => {
    route({ keys: [key('other', { name: 'backup script' })] });
    await render();
    expect(text()).toContain('No Obsidian key yet.');
    expect(button('Create a key for Obsidian')).toBeTruthy();
    expect(text()).toContain('Set up Obsidian');
    const steps = [...container!.querySelectorAll('h3')].map((h) => h.textContent?.replace(/^\d/, ''));
    expect(steps).toEqual(['Install', 'Connect', 'Choose', 'Sync']);
    expect(text()).toContain(CREATE_STEP);
    expect(text()).toContain('Choose a workspace and a folder on dosya for this vault.');
    expect(text()).toContain('On your other devices, repeat these steps with the same key and folder.');
    expect(rows()).toHaveLength(0);
  });

  it('while the plugin is not listed, says it is not in Community plugins yet and links no listing', async () => {
    plugin.listed = false;
    route({ keys: [] });
    await render();
    expect(text()).toContain(
      "The plugin is not in Obsidian's Community plugins yet. Once it is, install it in Obsidian from Settings, then Community plugins.",
    );
    expect(text()).not.toContain('search for dosya');
    // A plugin installed by hand links here from its own Create key button, so nothing asks anyone to wait.
    expect(text()).not.toMatch(/wait/i);
    expect(container!.querySelector(`a[href="${OBSIDIAN_PLUGIN_URL}"]`)).toBeNull();
    // The empty state says where the key goes without sending anyone to settings they may not have yet.
    expect(text()).toContain('Once you have the plugin, you paste it into the dosya plugin settings in Obsidian. Your dosya password is never needed.');
  });

  it("once listed, walks through Obsidian's Community plugins and links the listing", async () => {
    plugin.listed = true;
    route({ keys: [] });
    await render();
    expect(text()).toContain(
      'In Obsidian, open Settings, then Community plugins. Turn on community plugins if asked, choose Browse and search for dosya. '
      + 'Install it and turn it on. It is also on obsidian.md.',
    );
    expect(text()).not.toContain('Community plugins yet');
    expect(text()).not.toContain('Once you have the plugin');
    expect(text()).toContain('Paste it into the dosya plugin settings in Obsidian. Your dosya password is never needed.');
    const listing = container!.querySelector(`a[href="${OBSIDIAN_PLUGIN_URL}"]`) as HTMLAnchorElement;
    expect(listing.textContent).toBe('on obsidian.md');
    expect(listing.target).toBe('_blank');
    expect(listing.rel).toContain('noopener');
  });

  it('lists only keys named for Obsidian, with reach and status', async () => {
    route({
      keys: [
        key('a'),
        key('b', { name: 'Obsidian laptop', workspace_id: 'ws_1', last_used_at: null }),
        key('c', { name: 'my obsidian vault', scope: 'read' }),
        key('d', { name: 'n8n' }),
        key('e', { name: 'obsidianish backup' }),
        key('f', { name: 'Obsidianite' }),
        // Keys other integrations made, whose names hold the word.
        key('g', { name: 'Lightroom Classic: Lightroom Classic on Obsidian' }),
        key('h', { name: 'Obsidian notes', scope: 'wp_site' }),
      ],
    });
    await render();
    const [a, b, c] = rows();
    expect(rows()).toHaveLength(3);
    expect(a.textContent).toContain('Connected');
    expect(a.textContent).toContain('Every workspace');
    expect(b.textContent).toContain('Studio');
    expect(b.textContent).toContain('Ready, not used yet');
    expect(c.textContent).toContain('Read only, uploads will fail');
    expect(text()).not.toContain('obsidianish');
    expect(text()).not.toContain('Lightroom Classic');
    expect(text()).not.toContain('Obsidian notes');
    expect(text()).not.toContain('Obsidianite');
    expect(text()).toContain('Set up another device');
    expect(text()).toContain('Keys named Obsidian are listed here.');
    expect(container!.querySelector('a[href="/profile/api"]')?.textContent).toBe('Profile → API keys');
  });

  it('tells a key named for Obsidian from a Lightroom Classic device or a WordPress site that mentions it', () => {
    expect(isObsidianKey({ name: 'Obsidian', scope: 'full' })).toBe(true);
    expect(isObsidianKey({ name: 'Obsidian laptop', scope: 'full' })).toBe(true);
    expect(isObsidianKey({ name: 'my obsidian vault', scope: 'read' })).toBe(true);
    expect(isObsidianKey({ name: 'Obsidianite', scope: 'full' })).toBe(false);
    // The Lightroom Classic plug-in names each key "Lightroom Classic: <device>", whatever the device is called.
    expect(isObsidianKey({ name: 'Lightroom Classic: Lightroom Classic on Obsidian', scope: 'full' })).toBe(false);
    // A WordPress site's key is named after the site.
    expect(isObsidianKey({ name: 'Obsidian notes', scope: 'wp_site' })).toBe(false);
  });

  it('names each way a key fails the plugin, worst first', async () => {
    route({
      keys: [
        key('1', { name: 'Obsidian expired', expires_at: NOW - 1, scope: 'read', root_folder_id: 'fld_1' }),
        key('2', { name: 'Obsidian not expired', expires_at: NOW + 86400 }),
        key('3', { name: 'Obsidian anchored', workspace_id: 'ws_1', root_folder_id: 'fld_1', surfaces: 'webdav', scope: 'read' }),
        // The API counts any folder id as an anchor, an empty one included.
        key('4', { name: 'Obsidian blank anchor', workspace_id: 'ws_1', root_folder_id: '' }),
        key('5', { name: 'Obsidian webdav only', surfaces: 'webdav,s3', scope: 'read' }),
        // An empty protocol list allows none at all (credentialAllowsSurface).
        key('6', { name: 'Obsidian no protocols', surfaces: '' }),
        key('7', { name: 'Obsidian with api', surfaces: 'webdav, api' }),
        // Pinned to a workspace the account is no longer in: GET /api/workspaces does not list it.
        key('8', { name: 'Obsidian left workspace', workspace_id: 'ws_gone' }),
        key('9', { name: 'Obsidian left and limited', workspace_id: 'ws_gone', allowed_ips: '203.0.113.0/24', scope: 'read' }),
        // The API refuses every request from elsewhere or at other times, whatever the scope.
        key('10', { name: 'Obsidian networks', allowed_ips: '203.0.113.0/24' }),
        key('11', { name: 'Obsidian hours', active_hours: HOURS }),
        key('12', { name: 'Obsidian networks and hours', allowed_ips: '203.0.113.0/24', active_hours: HOURS, scope: 'read' }),
        key('13', { name: 'Obsidian hours and read', active_hours: HOURS, scope: 'read', last_used_at: null }),
        key('14', { name: 'Obsidian read', scope: 'read' }),
        key('15', { name: 'Obsidian upload', scope: 'upload' }),
        key('16', { name: 'Obsidian backup', scope: 'backup' }),
        key('17', { name: 'Obsidian unused', last_used_at: null }),
        key('18', { name: 'Obsidian pinned', workspace_id: 'ws_2' }),
        key('19', { name: 'Obsidian connected' }),
      ],
    });
    await render();
    expect(rows()).toHaveLength(19);
    const expected: [string, string, string][] = [
      ['Obsidian expired', 'Expired, create a new key', 'bg-amber-500'],
      ['Obsidian not expired', 'Connected', 'bg-green-500'],
      ['Obsidian anchored', 'Limited to one folder, the plugin cannot use it', 'bg-amber-500'],
      ['Obsidian blank anchor', 'Limited to one folder, the plugin cannot use it', 'bg-amber-500'],
      ['Obsidian webdav only', 'No API access, the plugin cannot use it', 'bg-amber-500'],
      ['Obsidian no protocols', 'No API access, the plugin cannot use it', 'bg-amber-500'],
      ['Obsidian with api', 'Connected', 'bg-green-500'],
      ['Obsidian left workspace', 'Workspace no longer available, create a new key', 'bg-amber-500'],
      ['Obsidian left and limited', 'Workspace no longer available, create a new key', 'bg-amber-500'],
      ['Obsidian networks', 'Limited to some networks, other devices may be refused', 'bg-amber-500'],
      ['Obsidian hours', 'Limited to set hours, sync stops outside them', 'bg-amber-500'],
      ['Obsidian networks and hours', 'Limited to some networks, other devices may be refused', 'bg-amber-500'],
      ['Obsidian hours and read', 'Limited to set hours, sync stops outside them', 'bg-amber-500'],
      ['Obsidian read', 'Read only, uploads will fail', 'bg-amber-500'],
      ['Obsidian upload', 'Upload only, the plugin needs full access', 'bg-amber-500'],
      ['Obsidian backup', 'Backup, the plugin needs full access', 'bg-amber-500'],
      ['Obsidian unused', 'Ready, not used yet', 'bg-muted-foreground'],
      ['Obsidian pinned', 'Connected', 'bg-green-500'],
      ['Obsidian connected', 'Connected', 'bg-green-500'],
    ];
    for (const [name, status, dot] of expected) {
      const cell = statusOf(name);
      expect(cell.textContent, name).toBe(status);
      expect(cell.querySelector(`.${dot}`), `${name} dot`).not.toBeNull();
    }
  });

  it('judges a workspace pin only against a workspace list that loaded', async () => {
    route({ keys: [key('a', { workspace_id: 'ws_gone' })], workspacesError: new ApiError(500, JSON.stringify({ ok: false, error: 'Database busy' })) });
    await render();
    expect(statusOf('Obsidian').textContent).toBe('Connected');
    expect(rows()[0].textContent).toContain('One workspace');
  });

  it("falls back on the session's workspace list when the page cannot load its own", async () => {
    useSession.setState({ workspaces: [ARCHIVE] });
    route({
      keys: [key('a', { workspace_id: 'ws_9' }), key('b', { name: 'Obsidian old', workspace_id: 'ws_gone' })],
      workspacesError: new ApiError(500, JSON.stringify({ ok: false, error: 'Database busy' })),
    });
    await render();
    expect(rows()[0].textContent).toContain('Archive');
    expect(statusOf('Obsidian').textContent).toBe('Connected');
    expect(statusOf('Obsidian old').textContent).toBe('Workspace no longer available, create a new key');
    await openCreateDialog();
    expect(await reachOptions()).toEqual(['Every workspace', 'Archive']);
    expect(text()).not.toContain(WORKSPACES_MISSING);
  });

  it("uses the page's own workspace list over the session's once it loads", async () => {
    useSession.setState({ workspaces: [ARCHIVE] });
    route({ keys: [key('a', { workspace_id: 'ws_1' })] });
    await render();
    // Reach column, then Status: ws_1 is only in the page's own list.
    expect(rows()[0].querySelectorAll('td')[2].textContent).toBe('Studio');
    expect(statusOf('Obsidian').textContent).toBe('Connected');
    expect(setupCard().querySelector('h2')?.textContent).toBe('Set up another device');
    await openCreateDialog();
    expect(await reachOptions()).toEqual(['Every workspace', 'Studio', 'Home']);
  });

  it('says a new key reaches every workspace when no workspace list could load', async () => {
    route({ keys: [], workspacesError: new ApiError(500, JSON.stringify({ ok: false, error: 'Database busy' })) });
    await render();
    await openCreateDialog();
    const note = document.getElementById('obsidian-reach-note');
    expect(note?.textContent).toBe(WORKSPACES_MISSING);
    expect(reachPicker().getAttribute('aria-describedby')).toBe('obsidian-reach-note');
    expect(await reachOptions()).toEqual(['Every workspace']);
  });

  it('asks for a new key while no key the plugin can use exists', async () => {
    route({ keys: [key('a', { expires_at: NOW - 1 }), key('b', { name: 'Obsidian office', allowed_ips: '203.0.113.0/24' })] });
    await render();
    expect(rows()).toHaveLength(2);
    expect(setupCard().querySelector('h2')?.textContent).toBe('Set up Obsidian');
    expect(setupCard().textContent).toContain(CREATE_STEP);
    expect(setupCard().textContent).not.toContain(PASTE_STEP);
  });

  it('pastes the existing key once one works, and sets up another device once one syncs', async () => {
    route({ keys: [key('a', { last_used_at: null })] });
    await render();
    expect(setupCard().querySelector('h2')?.textContent).toBe('Set up Obsidian');
    expect(setupCard().textContent).toContain(PASTE_STEP);
    expect(setupCard().textContent).not.toContain('Create a key above.');
    act(() => root!.unmount());
    root = null;
    container?.remove();

    route({ keys: [key('a')] });
    await render();
    expect(setupCard().querySelector('h2')?.textContent).toBe('Set up another device');
    expect(setupCard().textContent).toContain(PASTE_STEP);
  });

  it('creates a full-access key named Obsidian, shows it once and lists it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    route({ keys: [] });
    await render();
    expect(listLoads()).toBe(1);
    await openCreateDialog();
    expect(text()).toContain('A full-access key named Obsidian, which is what the dosya plugin needs.');
    await createKey();
    await flush();

    expect(posts()).toHaveLength(1);
    expect(posts()[0][0]).toBe('/api/me/api-keys');
    expect(JSON.parse(posts()[0][1].body)).toEqual({ name: 'Obsidian', scope: 'full' });
    expect(plainKey()?.textContent).toBe('dos_live_secret_value');
    expect(plainKey()?.getAttribute('dir')).toBe('ltr');
    expect(text()).toContain('This is the only time the key is shown.');
    // Not listed yet: the plugin may not be installed here, so the line says where the key goes once it is, and to keep it.
    expect(text()).toContain('Once you have the plugin, open Settings in Obsidian, then dosya, and paste this key under API key.');
    expect(text()).not.toContain('The plugin checks it straight away.');
    expect(text()).not.toMatch(/wait/i);
    expect(text()).toContain(KEEP_IT);

    // The list loads again and shows the new key; the Connect step now pastes it.
    expect(listLoads()).toBe(2);
    expect(rows()).toHaveLength(1);
    expect(statusOf('Obsidian').textContent).toBe('Ready, not used yet');
    expect(setupCard().textContent).toContain(PASTE_STEP);

    await act(async () => { (document.querySelector('button[aria-label="Copy key"]') as HTMLElement).click(); });
    expect(writeText).toHaveBeenCalledWith('dos_live_secret_value');

    // Closed and opened again, the dialog starts over: the key is not shown a second time.
    await act(async () => { button('Done')!.click(); });
    await flush();
    expect(plainKey()).toBeNull();
    await openCreateDialog();
    expect(plainKey()).toBeNull();
    expect(button('Create key')).toBeTruthy();
    expect(text()).not.toContain('dos_live_secret_value');
  });

  it('once listed, says to paste the new key into the plugin now', async () => {
    plugin.listed = true;
    route({ keys: [] });
    await render();
    await openCreateDialog();
    await createKey();
    expect(text()).toContain('In Obsidian, open Settings, then dosya, and paste this key under API key. The plugin checks it straight away.');
    expect(text()).not.toContain('Once you have the plugin');
    expect(text()).toContain(KEEP_IT);
  });

  it('sends one create request when Create key is pressed twice', async () => {
    route({ keys: [] });
    await render();
    await openCreateDialog();
    const create = button('Create key')!;
    await act(async () => { create.click(); create.click(); });
    await flush();
    expect(posts()).toHaveLength(1);
    expect(plainKey()?.textContent).toBe('dos_live_secret_value');
  });

  it('says so when the key cannot be copied', async () => {
    const error = vi.spyOn(toast, 'error');
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) }, configurable: true });
    route({ keys: [] });
    await render();
    await openCreateDialog();
    await createKey();
    await act(async () => { (document.querySelector('button[aria-label="Copy key"]') as HTMLElement).click(); });
    await flush();
    expect(error).toHaveBeenCalledWith('Copy failed');
    expect(plainKey()?.textContent).toBe('dos_live_secret_value');
  });

  it('pins the key to a workspace only when one is picked', async () => {
    route({ keys: [] });
    await render();
    await openCreateDialog();
    // The list loaded, so nothing under the picker.
    expect(text()).not.toContain(WORKSPACES_MISSING);
    const trigger = reachPicker();
    expect(trigger.textContent).toContain('Every workspace');
    await act(async () => { trigger.click(); await Promise.resolve(); });
    const studio = [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent?.trim() === 'Studio')!;
    expect(studio, 'Studio option').toBeTruthy();
    // base-ui commits a choice on the pointer sequence a real click sends.
    await act(async () => {
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
        studio.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
      }
      await Promise.resolve();
    });
    expect(trigger.textContent).toContain('Studio');
    await createKey();
    expect(posts()).toHaveLength(1);
    expect(JSON.parse(posts()[0][1].body)).toEqual({ name: 'Obsidian', scope: 'full', workspace_id: 'ws_1' });
  });

  it("shows the server's reason when the key cannot be created, and stays on the form", async () => {
    const error = vi.spyOn(toast, 'error');
    // The shape refuse() sends (apps/api/src/lib/refusal.ts) for the free plan's key cap.
    route({
      keys: [],
      createError: new ApiError(400, JSON.stringify({
        ok: false, error: 'The free plan allows 3 API keys. Delete one or upgrade for more.', code: 'api_key_free_limit',
      })),
    });
    await render();
    await openCreateDialog();
    await createKey();
    expect(error).toHaveBeenCalledWith('Could not create the key', 'The free plan allows 3 API keys. Delete one or upgrade for more.');
    expect(plainKey()).toBeNull();
    expect(button('Create key')).toBeTruthy();
    expect(listLoads()).toBe(1);
  });

  it('explains a workspace where the role cannot upload in its own words, not as a Read only offer', async () => {
    const error = vi.spyOn(toast, 'error');
    route({
      keys: [],
      createError: new ApiError(400, JSON.stringify({
        ok: false,
        error: 'Your role in that workspace cannot upload files, so a key pinned to it can only be Read only.',
        code: 'api_key_scope_exceeds_role',
      })),
    });
    await render();
    await openCreateDialog();
    await createKey();
    expect(error).toHaveBeenCalledWith(
      'Could not create the key',
      'Your role in that workspace cannot upload files, so the plugin cannot sync there. Choose another workspace.',
    );
    expect(button('Create key')).toBeTruthy();
  });

  it('revokes a key after an "Are you sure?" confirmation, once, and counts the links that went with it', async () => {
    const success = vi.spyOn(toast, 'success');
    route({ keys: [key('a')], linksRevoked: 2 });
    await render();
    const dialog = await askToRevoke('1d ago');
    expect(dialog.textContent).toContain('Are you sure?');
    expect(dialog.textContent).toContain(
      'You are revoking Obsidian, created 1d ago. The plugin stops syncing on every device that uses this key. '
      + 'Links you shared from Obsidian with this key stop working too. Your notes stay on your devices and on dosya.',
    );
    expect(dialog.querySelector('strong')?.textContent).toBe('Obsidian');
    const confirm = [...dialog.querySelectorAll('button')].filter((b) => b.textContent?.trim() === 'Revoke').pop()!;
    await act(async () => { confirm.click(); confirm.click(); });
    await flush();
    const deletes = apiMock.mock.calls.filter(([, init]) => init?.method === 'DELETE');
    expect(deletes).toHaveLength(1);
    expect(deletes[0][0]).toBe('/api/me/api-keys/a');
    expect(success).toHaveBeenCalledWith('Key revoked', 'Devices that used it can no longer sync. 2 links you shared with it stopped working.');
    expect(rows()).toHaveLength(0);
    expect(text()).toContain('No Obsidian key yet.');
  });

  it('names one revoked link in the singular, and none when the key shared nothing', async () => {
    const success = vi.spyOn(toast, 'success');
    route({ keys: [key('a')], linksRevoked: 1 });
    await render();
    let dialog = await askToRevoke('1d ago');
    await act(async () => { [...dialog.querySelectorAll('button')].filter((b) => b.textContent?.trim() === 'Revoke').pop()!.click(); });
    await flush();
    expect(success).toHaveBeenLastCalledWith('Key revoked', 'Devices that used it can no longer sync. 1 link you shared with it stopped working.');
    act(() => root!.unmount());
    root = null;
    container?.remove();

    route({ keys: [key('b')] });
    await render();
    dialog = await askToRevoke('1d ago');
    await act(async () => { [...dialog.querySelectorAll('button')].filter((b) => b.textContent?.trim() === 'Revoke').pop()!.click(); });
    await flush();
    expect(success).toHaveBeenLastCalledWith('Key revoked', 'Devices that used it can no longer sync.');
  });

  it('takes a key another tab or device already revoked as revoked: the dialog closes and the row goes before the list loads again', async () => {
    const success = vi.spyOn(toast, 'success');
    const error = vi.spyOn(toast, 'error');
    const server = route({ keys: [key('a')] });
    await render();
    const dialog = await askToRevoke('1d ago');
    server.revokeElsewhere('a');
    // The reload after the revoke stays unanswered, so what follows comes from the 404 alone.
    const release = server.holdListLoads();
    await confirmRevoke(dialog);
    expect(apiMock.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toHaveLength(1);
    expect(listLoads()).toBe(2);
    expect(success).toHaveBeenCalledWith('Key revoked', 'Devices that used it can no longer sync.');
    expect(error).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(rows()).toHaveLength(0);
    expect(text()).toContain('No Obsidian key yet.');

    // Once the reload answers, the list agrees.
    await act(async () => { release(); });
    await flush();
    expect(rows()).toHaveLength(0);
    expect(text()).toContain('No Obsidian key yet.');
  });

  it("keeps the dialog open with the server's reason when a revoke fails, and loads the list again", async () => {
    const success = vi.spyOn(toast, 'success');
    const error = vi.spyOn(toast, 'error');
    route({ keys: [key('a')], revokeError: new ApiError(500, JSON.stringify({ ok: false, error: 'Database busy' })) });
    await render();
    expect(listLoads()).toBe(1);
    const dialog = await askToRevoke('1d ago');
    const confirm = await confirmRevoke(dialog);
    expect(error).toHaveBeenCalledWith('Revoke failed', 'Database busy');
    expect(success).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('You are revoking Obsidian, created 1d ago.');
    expect(confirm.disabled).toBe(false);
    expect(listLoads()).toBe(2);
    expect(rows()).toHaveLength(1);
  });

  it('tells keys with the same name apart by when they were made', async () => {
    route({ keys: [key('a'), key('b', { created_at: NOW - 3 * 86400 })] });
    await render();
    expect(container!.querySelector('button[aria-label="Actions for Obsidian, created 1d ago"]')).not.toBeNull();
    let dialog = await askToRevoke('3d ago');
    expect(dialog.textContent).toContain('You are revoking Obsidian, created 3d ago.');
    await act(async () => { [...dialog.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Cancel')!.click(); });
    await flush();

    dialog = await askToRevoke('1d ago');
    expect(dialog.textContent).toContain('You are revoking Obsidian, created 1d ago.');
    expect(apiMock.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toHaveLength(0);
  });

  it('shows the server sentence when keys cannot load', async () => {
    route({ keysError: new ApiError(500, JSON.stringify({ ok: false, error: 'Database busy' })) });
    await render();
    expect(container!.querySelector('[role="alert"]')?.textContent).toBe('Database busy');
    expect(rows()).toHaveLength(0);
    expect(setupCard().textContent).toContain(CREATE_STEP);
  });

  it("shows Obsidian's logo in the header and links the integration page and the plans", async () => {
    route({ keys: [] });
    await render();
    expect(container!.querySelector('img[src="/obsidian-color.svg"]')).not.toBeNull();
    expect(container!.querySelector('h1')?.textContent).toBe('Obsidian');
    const docs = container!.querySelector('a[href="https://dosya.dev/integration/obsidian/"]') as HTMLAnchorElement;
    expect(docs.textContent).toContain('Obsidian integration page');
    expect(docs.target).toBe('_blank');
    expect(container!.querySelector('a[href="/billing"]')?.textContent).toBe('What each plan includes');
    expect(text()).toContain('If two devices change the same note, we keep both versions.');
  });
});
