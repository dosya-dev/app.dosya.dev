/**
 * The folder access dialog on the team page writes only a choice somebody
 * made. The page may be minutes old: sending the shown folder back unchanged
 * would lift a restriction a colleague added in the meantime.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const NOW = Math.floor(Date.now() / 1000);
const ME = { membership_id: 'm1', user_id: 'u1', role_id: 'role_owner', joined_at: NOW, name: 'Zeynep', email: 'z@example.test', is_you: true, avatar_url: null, last_active_at: NOW, root_folder_id: null as string | null, root_folder_name: null as string | null };
const FOLDERS: Record<string, string> = { f1: 'Clients', f2: 'Reports' };
const ROLES = [{ id: 'role_member', name: 'Member', permissions: {} }, { id: 'role_viewer', name: 'Viewer', permissions: {} }];

/** The member's folder and role as the server holds them. */
let folder: string | null = null;
let role = 'role_member';
let writes: Record<string, unknown>[] = [];
/** What the next saves come to, in this order. A save without an entry is stored and answered. */
let outcomes: { stored: boolean; error: Error }[] = [];
/** While set, a save is stored but its answer waits for this. */
let answerSaves: Promise<void> | null = null;
/** While set, an answer to GET /api/team waits here, with what the server held when it was asked. */
let held: { answer: () => void; fail: () => void }[] | null = null;

vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return {
    ...actual,
    API_BASE: '',
    api: async (path: string, init?: { method?: string; body?: string }) => {
      if (init?.method === 'PUT' && path === '/api/team/members/m2') {
        const body = JSON.parse(init.body!) as { root_folder_id?: string | null; role_id?: string };
        writes.push(body);
        const outcome = outcomes.shift();
        if (!outcome || outcome.stored) {
          if (body.root_folder_id !== undefined) folder = body.root_folder_id;
          if (body.role_id !== undefined) role = body.role_id;
        }
        if (answerSaves) await answerSaves;
        if (outcome) throw outcome.error;
        return { ok: true };
      }
      if (path.startsWith('/api/team/invite-link')) return { ok: true, links: [] };
      if (path.startsWith('/api/team')) {
        const workspace = path.endsWith('=ws2') ? 'Beta' : 'Acme';
        const other = { ...ME, membership_id: 'm2', user_id: 'u2', role_id: role, name: 'Ali', email: 'a@example.test', is_you: false, root_folder_id: folder, root_folder_name: folder && FOLDERS[folder] };
        if (held) await new Promise<void>((answer, reject) => { held!.push({ answer, fail: () => reject(new TypeError('Failed to fetch')) }); });
        return { ok: true, members: workspace === 'Beta' ? [ME, { ...other, membership_id: 'm3', name: 'Berk' }] : [ME, other, { ...other, membership_id: 'm4', name: 'Can', root_folder_id: 'f2', root_folder_name: 'Reports' }], workspace: { name: workspace }, invites: [], activity: [], stats: { members: 2, pending: 0, shares_this_week: 0 } };
      }
      if (path.startsWith('/api/roles')) return { ok: true, roles: ROLES };
      if (path.startsWith('/api/me/permissions')) return { ok: true, user_id: 'u1', role_id: 'role_owner', role_name: 'Owner', is_builtin: true, root_folder_id: null, root_folder_name: null, permissions: { manage_roles: true } };
      throw new Error(`unmocked ${path}`);
    },
  };
});
// The picker has its own tests; here it is two folders to choose from.
vi.mock('@/components/folder-picker-dialog', () => ({
  FolderPickerDialog: ({ onSelect }: { onSelect: (id: string, name: string) => void }) => (
    <>{Object.entries(FOLDERS).map(([id, name]) => <button key={id} type="button" onClick={() => onSelect(id, name)}>{`pick ${name}`}</button>)}</>
  ),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast }));

const { ApiError } = await import('@/api/client');
const { default: TeamsPage } = await import('./teams');
const { useWorkspace } = await import('@/stores/workspace');

let root: Root | null = null;
vi.setConfig({ testTimeout: 20_000 });
beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => { useWorkspace.setState({ activeId: 'ws1' }); folder = null; role = 'role_member'; writes = []; outcomes = []; answerSaves = null; held = null; });
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (text: string) => [...document.querySelectorAll('button')].filter((b) => b.textContent?.trim() === text).at(-1)!;
const press = async (el: HTMLElement) => { await act(async () => { el.click(); }); await flush(); };
const dialogOpen = () => [...document.querySelectorAll('[data-slot="dialog-content"]')].some((d) => d.textContent?.includes('Folder access'));

const dialogText = () => [...document.querySelectorAll('[data-slot="dialog-content"]')].map((d) => d.textContent).join('');
const aliRow = () => [...document.querySelectorAll('[role="row"]')].find((r) => r.textContent?.includes('Ali'))!;
const reopen = () => press(document.querySelector<HTMLElement>('[aria-label="Set folder access"]')!);
const choose = async (name: string) => { await press(button('Choose folder…')); await press(button(`pick ${name}`)); };
const settle = async (list: { answer: () => void; fail: () => void }, how: 'answer' | 'fail' = 'answer') => { await act(async () => { list[how](); }); await flush(); };

/** The team page with the folder access dialog open for Ali. */
async function openDialog() {
  const box = document.createElement('div');
  document.body.appendChild(box);
  root = createRoot(box);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
  await act(async () => { root!.render(<QueryClientProvider client={qc}><MemoryRouter><TeamsPage /></MemoryRouter></QueryClientProvider>); });
  await flush();
  await press(document.querySelector<HTMLElement>('[aria-label="Set folder access"]')!);
  expect(dialogOpen()).toBe(true);
}

describe('folder access dialog', () => {
  it('Save without a change keeps a restriction somebody else just added', async () => {
    await openDialog();
    folder = 'f1'; // elsewhere, a colleague limits Ali to Clients
    await press(button('Save'));
    expect(writes).toEqual([]);
    expect(folder).toBe('f1');
    expect(dialogOpen()).toBe(false);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('Save without a change sends nothing for a member who is already limited', async () => {
    folder = 'f1';
    await openDialog();
    await press(button('Save'));
    expect(writes).toEqual([]);
  });

  it('picking the folder that is already set is not a change', async () => {
    folder = 'f1';
    await openDialog();
    await press(button('Clear'));
    await press(button('Choose folder…'));
    await press(button('pick Clients'));
    await press(button('Save'));
    expect(writes).toEqual([]);
  });

  it('Clear lifts the restriction', async () => {
    folder = 'f1';
    await openDialog();
    await press(button('Clear'));
    await press(button('Save'));
    expect(writes).toEqual([{ root_folder_id: null }]);
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(dialogOpen()).toBe(false);
  });

  it('a chosen folder is saved', async () => {
    await openDialog();
    await press(button('Choose folder…'));
    await press(button('pick Reports'));
    await press(button('Save'));
    expect(writes).toEqual([{ root_folder_id: 'f2' }]);
  });
});

describe('folder access right after a save', () => {
  // A slow connection: the list is asked for again after every save.
  it('shows what was saved while the list is still loading, and can put it back', async () => {
    folder = 'f1';
    await openDialog();
    held = [];
    await press(button('Clear'));
    await press(button('Save'));
    expect(held).toHaveLength(1);
    expect(aliRow().textContent).toContain('Whole workspace');

    await reopen();
    expect(dialogText()).not.toContain('Clients');
    await choose('Clients');
    await press(button('Save'));
    expect(writes).toEqual([{ root_folder_id: null }, { root_folder_id: 'f1' }]);
    expect(folder).toBe('f1');
    expect(aliRow().textContent).toContain('Clients');
  });

  it('an answer from before the save does not bring the old folder back', async () => {
    await openDialog();
    held = [];
    await choose('Clients');
    await press(button('Save'));
    await reopen();
    await press(button('Clear'));
    await press(button('Save'));
    const [beforeSecondSave, afterSecondSave] = held;

    await settle(beforeSecondSave);
    expect(aliRow().textContent).toContain('Whole workspace');
    await settle(afterSecondSave);
    expect(aliRow().textContent).toContain('Whole workspace');
  });

  it('nor when it is the last one to arrive', async () => {
    await openDialog();
    held = [];
    await choose('Clients');
    await press(button('Save'));
    await reopen();
    await press(button('Clear'));
    await press(button('Save'));
    const [beforeSecondSave, afterSecondSave] = held;

    await settle(afterSecondSave);
    await settle(beforeSecondSave);
    expect(aliRow().textContent).toContain('Whole workspace');
    await reopen();
    await press(button('Save'));
    expect(writes).toHaveLength(2);
    expect(folder).toBeNull();
  });

  it('nor does its failure hide the list', async () => {
    await openDialog();
    held = [];
    await choose('Clients');
    await press(button('Save'));
    await reopen();
    await press(button('Clear'));
    await press(button('Save'));
    const [beforeSecondSave, afterSecondSave] = held;

    await settle(afterSecondSave);
    await settle(beforeSecondSave, 'fail');
    expect(document.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(aliRow().textContent).toContain('Whole workspace');
  });
});

describe('folder access opened again while the save of the same member is running', () => {
  /** Ali limited to Clients by a save that is stored but not answered yet, and the dialog opened again. */
  async function reopenedWhileSaving(outcome?: { stored: boolean; error: Error }) {
    await openDialog();
    let answer: () => void = () => {};
    answerSaves = new Promise<void>((r) => { answer = r; });
    if (outcome) outcomes = [outcome];
    await choose('Clients');
    await press(button('Save'));
    await press(button('Cancel'));
    await reopen();
    return async () => { answerSaves = null; await act(async () => { answer(); }); await flush(); };
  }

  it('the answer leaves the dialog and a folder picked in it alone', async () => {
    const answer = await reopenedWhileSaving();
    await choose('Reports');
    await answer();
    expect(dialogOpen()).toBe(true);
    expect(dialogText()).toContain('Reports');
    await press(button('Save'));
    expect(writes).toEqual([{ root_folder_id: 'f1' }, { root_folder_id: 'f2' }]);
    expect(folder).toBe('f2');
  });

  it('with nothing picked it shows what was saved, and Save does not lift it', async () => {
    const answer = await reopenedWhileSaving();
    await answer();
    expect(dialogText()).toContain('Clients');
    await press(button('Save'));
    expect(writes).toEqual([{ root_folder_id: 'f1' }]);
    expect(folder).toBe('f1');
  });

  it('after a save that got no answer, Save sends what the dialog shows', async () => {
    const answer = await reopenedWhileSaving({ stored: true, error: new TypeError('Failed to fetch') });
    await answer();
    expect(dialogOpen()).toBe(true);
    await press(button('Save'));
    expect(writes).toEqual([{ root_folder_id: 'f1' }, { root_folder_id: null }]);
    expect(folder).toBeNull();
  });

  it('the folder cannot be changed in the dialog that is saving', async () => {
    folder = 'f2';
    await openDialog();
    let answer: () => void = () => {};
    answerSaves = new Promise<void>((r) => { answer = r; });
    await press(button('Clear'));
    await press(button('Save'));
    expect(button('Choose folder…').disabled).toBe(true);
    await act(async () => { answer(); });
    await flush();
    expect(dialogOpen()).toBe(false);
  });
});

describe('folder access after a save that was not answered', () => {
  const lost = () => ({ stored: true, error: new TypeError('Failed to fetch') });
  const serverError = () => ({ stored: true, error: new ApiError(500, JSON.stringify({ ok: false, error: 'Internal error' })) });
  const refused = () => ({ stored: false, error: new ApiError(400, JSON.stringify({ ok: false, error: 'Folder not found in this workspace' })) });

  it.each([['no answer', lost], ['a server error', serverError]])('%s: putting the old folder back is sent', async (_, outcome) => {
    folder = 'f1';
    await openDialog();
    outcomes = [outcome()];
    await press(button('Clear'));
    await press(button('Save'));
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(dialogOpen()).toBe(true);
    expect(folder).toBeNull();

    await choose('Clients');
    await press(button('Save'));
    expect(writes).toEqual([{ root_folder_id: null }, { root_folder_id: 'f1' }]);
    expect(folder).toBe('f1');
    expect(dialogOpen()).toBe(false);
  });

  it('the dialog opened again before the new list is there sends what it shows', async () => {
    folder = 'f1';
    await openDialog();
    held = [];
    outcomes = [lost()];
    await press(button('Clear'));
    await press(button('Save'));
    await press(button('Cancel'));

    await reopen();
    expect(dialogText()).toContain('Clients');
    await press(button('Save'));
    expect(writes).toEqual([{ root_folder_id: null }, { root_folder_id: 'f1' }]);
    expect(folder).toBe('f1');
  });

  it('the list is asked for again and tells what was stored', async () => {
    folder = 'f1';
    await openDialog();
    outcomes = [lost()];
    await press(button('Clear'));
    await press(button('Save'));
    await press(button('Cancel'));
    expect(aliRow().textContent).toContain('Whole workspace');

    await reopen();
    await press(button('Save'));
    expect(writes).toHaveLength(1);
  });

  it('its error, coming after the dialog was closed, does not open it again', async () => {
    folder = 'f1';
    await openDialog();
    let answer: () => void = () => {};
    answerSaves = new Promise<void>((r) => { answer = r; });
    outcomes = [lost()];
    await press(button('Clear'));
    await press(button('Save'));
    await press(button('Cancel'));
    await act(async () => { answer(); });
    await flush();
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(dialogOpen()).toBe(false);
  });

  it.each([['fails', () => [lost()]], ['is stored', () => []]])('one that %s leaves the dialog of the next member alone', async (_, next) => {
    folder = 'f1';
    await openDialog();
    let answer: () => void = () => {};
    answerSaves = new Promise<void>((r) => { answer = r; });
    outcomes = next();
    await press(button('Clear'));
    await press(button('Save'));
    await press(button('Cancel'));
    await press([...document.querySelectorAll<HTMLElement>('[aria-label="Set folder access"]')][1]);
    expect(dialogText()).toContain('Can');
    await act(async () => { answer(); });
    await flush();
    expect(dialogOpen()).toBe(true);
    expect(dialogText()).toContain('Can');
    expect(dialogText()).toContain('Reports');
    await press(button('Save'));
    expect(writes).toEqual([{ root_folder_id: null }]);
  });

  it('a refusal stored nothing: putting the old folder back sends nothing', async () => {
    folder = 'f1';
    await openDialog();
    outcomes = [refused()];
    await press(button('Clear'));
    await choose('Reports');
    await press(button('Save'));
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(dialogOpen()).toBe(true);

    await press(button('Clear'));
    await choose('Clients');
    await press(button('Save'));
    expect(writes).toEqual([{ root_folder_id: 'f2' }]);
    expect(folder).toBe('f1');
  });
});

describe('a role right after it was changed', () => {
  const roleSelect = () => aliRow().querySelector<HTMLButtonElement>('button[role="combobox"]')!;
  const pickRole = async (label: string) => {
    await act(async () => { roleSelect().click(); });
    await flush();
    const option = [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent?.trim() === label)!;
    expect(option, `no option ${label}`).toBeDefined();
    // The list commits a choice on the pointer sequence of a real click.
    await act(async () => { for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) option.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true })); });
    await flush();
  };

  it('shows while the list is still loading, and can be put back', async () => {
    await openDialog();
    await press(button('Cancel'));
    held = [];
    await pickRole('Viewer');
    expect(roleSelect().textContent).toContain('Viewer');
    await pickRole('Member');
    expect(writes).toEqual([{ role_id: 'role_viewer' }, { role_id: 'role_member' }]);
    expect(role).toBe('role_member');
  });

  it('that finishes after a switch of the workspace leaves the list of the new one', async () => {
    await openDialog();
    await press(button('Cancel'));
    held = [];
    let answer: () => void = () => {};
    answerSaves = new Promise<void>((r) => { answer = r; });
    await pickRole('Viewer');
    await act(async () => { useWorkspace.setState({ activeId: 'ws2' }); });
    await flush();
    await act(async () => { answer(); });
    await flush();
    for (const list of [...held].reverse()) await settle(list);
    expect(document.body.textContent).toContain('Berk');
    expect(document.body.textContent).not.toContain('Ali');
  });
});
