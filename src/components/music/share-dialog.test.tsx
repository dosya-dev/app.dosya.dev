import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
vi.mock('@/lib/toast', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));

const { ShareDialog } = await import('./share-dialog');
const { rosterQueryKey } = await import('@/components/album/members-dialog');
const { useWorkspace } = await import('@/stores/workspace');
const { ApiError } = await import('@/api/client');
const { toast } = await import('@/lib/toast');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

const list = {
  id: 'l1', created_by: 'u1', kind: 'playlist', title: 'Road trip', description: null, cover_file_id: null, home_folder_id: null,
  artist: null, album_type: null, release_date: null, genre: null, created_at: 1, updated_at: 2, access: 'owner', song_count: 3,
  duration_ms: 1, cover_file_ids: [], member_count: 1, is_shared: true, owner_name: 'Firat',
} as never;
const roster = [
  { user_id: 'u1', name: 'Firat Kaya', email: 'f@x.io', avatar_url: null, is_you: true },
  { user_id: 'u2', name: 'Ada Lovelace', email: 'ada@x.io', avatar_url: null },
  { user_id: 'u3', name: 'Grace Hopper', email: 'grace@x.io', avatar_url: null },
];

let members: unknown[] = [];
let rosterDenied = false;
let rosterAll: unknown[] | null = null;
let root: Root | null = null;
let el: HTMLDivElement | null = null;
const onOpenChange = vi.fn();
const puts = () => apiMock.mock.calls.filter((c) => (c[1] as { method?: string } | undefined)?.method === 'PUT');

beforeEach(() => {
  members = [{ principal_type: 'user', principal_id: 'u2', role: 'viewer' }];
  rosterDenied = false;
  rosterAll = null;
  onOpenChange.mockReset();
  useWorkspace.setState({ activeId: 'ws_1' });
  apiMock.mockReset();
  apiMock.mockImplementation((p: unknown, init?: { method?: string }) => {
    const path = String(p);
    if (path.startsWith('/api/music/lists/l1/members')) return Promise.resolve({ ok: true, members: init?.method === 'PUT' ? [] : members });
    if (path.startsWith('/api/team')) return rosterDenied ? Promise.reject(new Error('403')) : Promise.resolve({ ok: true, members: rosterAll ?? roster });
    return Promise.resolve({ ok: true });
  });
});
afterEach(() => { if (root) act(() => root!.unmount()); el?.remove(); root = null; el = null; });

const flush = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function mount() {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ShareDialog list={list} open onOpenChange={onOpenChange} />
      </QueryClientProvider>,
    );
  });
  await flush();
}
const q = <T extends Element>(s: string) => document.body.querySelector<T>(s);
const change = async (sel: HTMLSelectElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sel, value);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
};
const click = async (e: Element | null) => { await act(async () => { (e as HTMLElement).click(); }); await flush(); };

describe('ShareDialog', () => {
  it('role change and workspace switch produce one setMembers call with the full member list', async () => {
    await mount();
    expect(q('[data-testid="share-dialog"]')!.textContent).toContain('Ada Lovelace');
    await change(q<HTMLSelectElement>('[data-person="u2"] select')!, 'editor');
    await click(q('[data-testid="share-everyone-switch"]'));
    await change(q<HTMLSelectElement>('[data-testid="share-everyone-role"]')!, 'contributor');
    expect(puts()).toHaveLength(0);
    await click(q('[data-testid="share-done"]'));
    expect(puts()).toHaveLength(1);
    const body = JSON.parse((puts()[0][1] as { body: string }).body);
    expect(body.workspace_id).toBe('ws_1');
    expect(body.members).toEqual([
      { principal_type: 'workspace', principal_id: 'ws_1', role: 'contributor' },
      { principal_type: 'user', principal_id: 'u2', role: 'editor' },
    ]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('Remove drops the person and an invited person joins as a listener', async () => {
    await mount();
    await change(q<HTMLSelectElement>('[data-person="u2"] select')!, 'remove');
    const input = q<HTMLInputElement>('[data-testid="share-invite-input"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'grace');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // The owner never shows up as someone to invite.
    expect(q('[data-invite="u1"]')).toBeNull();
    await click(q('[data-invite="u3"]'));
    await click(q('[data-testid="share-done"]'));
    const body = JSON.parse((puts()[0][1] as { body: string }).body);
    expect(body.members).toEqual([{ principal_type: 'user', principal_id: 'u3', role: 'viewer' }]);
  });

  it('keeps stored members when the roster is not readable', async () => {
    rosterDenied = true;
    await mount();
    await click(q('[data-testid="share-done"]'));
    const body = JSON.parse((puts()[0][1] as { body: string }).body);
    expect(body.members).toEqual([{ principal_type: 'user', principal_id: 'u2', role: 'viewer' }]);
  });

  it('explains when the 100-member cap is reached and stops inviting', async () => {
    members = Array.from({ length: 100 }, (_, i) => ({ principal_type: 'user', principal_id: `x${i}`, role: 'viewer' }));
    rosterAll = Array.from({ length: 100 }, (_, i) => ({ user_id: `x${i}`, name: `Person ${i}`, email: `p${i}@x.io`, avatar_url: null }));
    await mount();
    expect(q('[data-testid="share-full"]')!.textContent).toContain('100');
    expect(q<HTMLInputElement>('[data-testid="share-invite-input"]')!.disabled).toBe(true);
    await change(q<HTMLSelectElement>('[data-person="x0"] select')!, 'remove');
    expect(q('[data-testid="share-full"]')).toBeNull();
    expect(q<HTMLInputElement>('[data-testid="share-invite-input"]')!.disabled).toBe(false);
  });

  it('with 100 people the workspace switch is off limits instead of dropping someone', async () => {
    members = Array.from({ length: 100 }, (_, i) => ({ principal_type: 'user', principal_id: `x${i}`, role: 'viewer' }));
    rosterAll = Array.from({ length: 100 }, (_, i) => ({ user_id: `x${i}`, name: `Person ${i}`, email: `p${i}@x.io`, avatar_url: null }));
    await mount();
    const everyone = q<HTMLButtonElement>('[data-testid="share-everyone-switch"]')!;
    await click(everyone);
    expect(everyone.getAttribute('aria-checked')).toBe('false');
    expect(everyone.disabled).toBe(true);
    expect(document.getElementById(everyone.getAttribute('aria-describedby') ?? '')?.textContent).toContain('100');
    await click(q('[data-testid="share-done"]'));
    expect(JSON.parse((puts()[0][1] as { body: string }).body).members).toEqual(members);
  }, 20_000);

  it('says that songs stay in Files', async () => {
    await mount();
    expect(q('[data-testid="share-dialog"]')!.textContent).toContain('Songs stay where they are in Files. A list only points to them.');
  });
});

// Two windows sharing the same list: a save changes only what this dialog changed.
describe('ShareDialog next to another window', () => {
  const person = (id: string, role = 'viewer') => ({ principal_type: 'user', principal_id: id, role });
  const bodies = () => puts().map((c) => JSON.parse((c[1] as { body: string }).body)) as { members: unknown[]; base?: unknown[] }[];
  const roleOf = (id: string) => q<HTMLSelectElement>(`[data-person="${id}"] select`)?.value;
  let held: Promise<void> | null = null;
  let heldTeam: Promise<void> | null = null;
  let heldSave: Promise<void> | null = null;
  let saved: unknown[] = [];
  /** The body of a 400: what the server says when it does not take a list. */
  let refusal: Record<string, unknown> | null = null;
  const gate = () => { let open!: () => void; const p = new Promise<void>((r) => { open = r; }); return { p, open }; };
  let setOpen: (o: boolean) => void = () => {};
  function Host() {
    const [open, set] = useState(false);
    setOpen = set;
    return <ShareDialog list={list} open={open} onOpenChange={set} />;
  }
  let qc: QueryClient;
  async function mountHost() {
    el = document.createElement('div');
    document.body.appendChild(el);
    root = createRoot(el);
    await act(async () => { root!.render(<QueryClientProvider client={qc}><Host /></QueryClientProvider>); });
    await flush();
  }
  const setDialog = async (open: boolean) => { await act(async () => { setOpen(open); }); await flush(); };
  const search = async (text: string) => {
    const input = q<HTMLInputElement>('[data-testid="share-invite-input"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush();
  };

  beforeEach(() => {
    held = null; heldTeam = null; heldSave = null; saved = []; refusal = null;
    vi.mocked(toast.error).mockReset();
    // The app's own staleTime: every opening must ask again all the same.
    qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
    apiMock.mockImplementation(async (p: unknown, init?: { method?: string }) => {
      const path = String(p);
      if (path.startsWith('/api/team')) { const now = rosterAll ?? roster; await heldTeam; return { ok: true, members: now }; }
      if (init?.method === 'PUT') { await heldSave; if (refusal) throw new ApiError(400, JSON.stringify({ ok: false, ...refusal })); return { ok: true, members: saved }; }
      const now = members;
      await held;
      return { ok: true, members: now };
    });
  });

  it('sends the list it started from with a save, so the server knows what was changed here', async () => {
    members = [{ ...person('u2', 'contributor'), list_id: 'l1', added_by: 'u1', added_at: 5 }];
    await mountHost();
    await setDialog(true);
    await click(q('[data-testid="share-everyone-switch"]'));
    await click(q('[data-testid="share-done"]'));
    expect(bodies()).toEqual([{
      workspace_id: 'ws_1',
      members: [{ principal_type: 'workspace', principal_id: 'ws_1', role: 'viewer' }, person('u2', 'contributor')],
      base: [person('u2', 'contributor')],
    }]);
  });

  it('asks for the list again each time it opens and shows it: somebody removed elsewhere is not sent', async () => {
    await mountHost();
    await setDialog(true);
    expect(roleOf('u2')).toBe('viewer');
    await setDialog(false);
    members = [person('u3', 'editor')]; // another window swapped Ada for Grace
    await setDialog(true);
    expect(q('[data-person="u2"]')).toBeNull();
    expect(roleOf('u3')).toBe('editor');
    await change(q<HTMLSelectElement>('[data-person="u3"] select')!, 'viewer');
    await click(q('[data-testid="share-done"]'));
    expect(bodies()[0]).toMatchObject({ members: [person('u3')], base: [person('u3', 'editor')] });
  });

  it('a newer list that arrives after a change overwrites nothing, and the save names the list that was on screen', async () => {
    await mountHost();
    await setDialog(true);
    await setDialog(false);
    const late = gate();
    held = late.p;
    members = [person('u3')];
    await setDialog(true);
    await change(q<HTMLSelectElement>('[data-person="u2"] select')!, 'editor');
    late.open();
    await flush();
    expect(roleOf('u2')).toBe('editor');
    expect(q('[data-person="u3"]')).toBeNull();
    await click(q('[data-testid="share-done"]'));
    expect(bodies()[0]).toMatchObject({ members: [person('u2', 'editor')], base: [person('u2')] });
  });

  it('opens with the saved list at once, before it has been read again', async () => {
    await mountHost();
    await setDialog(true);
    await change(q<HTMLSelectElement>('[data-person="u2"] select')!, 'remove');
    saved = [person('u3', 'contributor')]; // the merged list the server stored
    held = new Promise(() => {});
    await click(q('[data-testid="share-done"]'));
    expect(q('[data-testid="share-dialog"]')).toBeNull();
    await setDialog(true);
    expect(q('[data-person="u2"]')).toBeNull();
    expect(roleOf('u3')).toBe('contributor');
  });

  it('takes no change while a save is running, so nothing is lost when the dialog closes, and takes them again when it failed', async () => {
    await mountHost();
    await setDialog(true);
    await search('grace');
    let fail!: (e: Error) => void;
    heldSave = new Promise((_, reject) => { fail = reject; });
    await click(q('[data-testid="share-done"]'));
    await click(q('[data-invite="u3"]'));
    await change(q<HTMLSelectElement>('[data-person="u2"] select')!, 'remove');
    await click(q('[data-testid="share-everyone-switch"]'));
    expect(roleOf('u3')).toBeUndefined();
    expect(q<HTMLInputElement>('[data-testid="share-invite-input"]')!.value).toBe('grace');
    expect(roleOf('u2')).toBe('viewer');
    expect(q('[data-testid="share-everyone-switch"]')!.getAttribute('aria-checked')).toBe('false');
    fail(new Error('offline'));
    await flush();
    await click(q('[data-invite="u3"]'));
    await change(q<HTMLSelectElement>('[data-person="u2"] select')!, 'editor');
    heldSave = null;
    await click(q('[data-testid="share-done"]'));
    expect(bodies().map((b) => b.members)).toEqual([[person('u2')], [person('u2', 'editor'), person('u3')]]);
    expect(q('[data-testid="share-dialog"]')).toBeNull();
  });

  it('nobody can be added before the list is there, so no pick is lost when it arrives', async () => {
    const late = gate();
    held = late.p;
    await mountHost();
    await setDialog(true);
    await search('grace');
    expect(q('[data-invite="u3"]')).toBeNull();
    expect(q('[data-testid="share-search-loading"]')).not.toBeNull();
    late.open();
    await flush();
    await click(q('[data-invite="u3"]'));
    await click(q('[data-testid="share-done"]'));
    expect(bodies()[0]).toMatchObject({ members: [person('u2'), person('u3')], base: [person('u2')] });
  });

  it('takes off nobody but the people removed here, also when it does not know their names', async () => {
    qc.setQueryData(rosterQueryKey('ws_1'), roster);
    await mountHost();
    rosterAll = [roster[0], roster[2], { user_id: 'u4', name: 'Eve', email: 'eve@x.io', avatar_url: null }]; // Ada left, Eve joined
    members = [person('u2'), person('u4')];
    const late = gate();
    heldTeam = late.p;
    await setDialog(true);
    await click(q('[data-testid="share-done"]'));
    expect(bodies()[0].members).toEqual([person('u2'), person('u4')]);
    saved = members;
    late.open();
    await setDialog(true);
    expect(q('[data-person="u4"]')!.textContent).toContain('Eve');
    expect(q('[data-person="u2"]')).toBeNull(); // nobody to give a role to any more
    await click(q('[data-testid="share-done"]'));
    // Who has left is the server's to know: it drops that row, and it alone.
    expect(bodies()[1]).toMatchObject({ members: [person('u2'), person('u4')], base: [person('u2'), person('u4')] });
  });

  it('Done without a change keeps somebody who joined after the names were read', async () => {
    await mountHost();
    await setDialog(true);
    members = [person('u2'), person('u4', 'editor')]; // Eve joined and was added in another window
    await act(async () => { await qc.invalidateQueries({ queryKey: ['music', 'ws_1'] }); }); // an upload finished: the list is read again, the names are not
    await flush();
    await click(q('[data-testid="share-done"]'));
    expect(bodies()[0]).toMatchObject({ members: [person('u2'), person('u4', 'editor')], base: [person('u2'), person('u4', 'editor')] });
  });

  it('somebody who has left the workspace takes no place on a full list', async () => {
    members = Array.from({ length: 100 }, (_, i) => person(`x${i}`));
    rosterAll = [...roster, ...Array.from({ length: 99 }, (_, i) => ({ user_id: `x${i}`, name: `Person ${i}`, email: `p${i}@x.io`, avatar_url: null }))];
    await mountHost();
    await setDialog(true);
    expect(q('[data-testid="share-full"]')).toBeNull();
    await search('grace');
    await click(q('[data-invite="u3"]'));
    await click(q('[data-testid="share-done"]'));
    expect(bodies()[0]).toMatchObject({ members: [...members, person('u3')], base: members });
  }, 20_000);

  describe('after the server refused the list', () => {
    const toasts = () => vi.mocked(toast.error).mock.calls.map((c) => String(c[0]));

    it('a list another window filled up: says so and goes on from the list as it is now, with what was changed here', async () => {
      await mountHost();
      await setDialog(true);
      await search('grace');
      await click(q('[data-invite="u3"]'));
      await click(q('[data-testid="share-everyone-switch"]'));
      members = [person('u2', 'editor'), person('u4')];
      refusal = { error: 'At most 100 members', code: 'too_many_members' };
      await click(q('[data-testid="share-done"]'));
      expect(toasts()).toEqual(['This list is shared with as many people as it can be (100). Remove someone to add another.']);
      expect(roleOf('u2')).toBe('editor');
      refusal = null;
      await click(q('[data-testid="share-everyone-switch"]'));
      await click(q('[data-testid="share-done"]'));
      expect(bodies()[1]).toMatchObject({ members: [person('u2', 'editor'), person('u4'), person('u3')], base: members });
      expect(q('[data-testid="share-dialog"]')).toBeNull();
    });

    it('goes on from the list as it is now, also when Music is refreshed while that list is on its way', async () => {
      await mountHost();
      await setDialog(true);
      await click(q('[data-testid="share-everyone-switch"]'));
      members = [person('u2'), person('u3', 'editor')];
      refusal = { error: 'At most 100 members', code: 'too_many_members' };
      const late = gate();
      held = late.p;
      await click(q('[data-testid="share-done"]'));
      await act(async () => { void qc.invalidateQueries({ queryKey: ['music', 'ws_1'] }); }); // a song that finished uploading does this
      await flush();
      late.open();
      await flush();
      expect(roleOf('u3')).toBe('editor');
      refusal = null;
      await click(q('[data-testid="share-done"]'));
      expect(bodies()[1]).toMatchObject({ members: [{ principal_type: 'workspace', principal_id: 'ws_1', role: 'viewer' }, person('u2'), person('u3', 'editor')], base: members });
    });

    it('an answer that was asked for before a save does not come back at the next opening', async () => {
      await mountHost();
      await setDialog(true);
      await change(q<HTMLSelectElement>('[data-person="u2"] select')!, 'editor');
      refusal = { error: 'At most 100 members', code: 'too_many_members' };
      const late = gate();
      held = late.p;
      await click(q('[data-testid="share-done"]'));
      refusal = null;
      saved = [person('u2', 'editor')];
      held = new Promise(() => {}); // no list asked for from here on arrives
      await click(q('[data-testid="share-done"]'));
      expect(q('[data-testid="share-dialog"]')).toBeNull();
      late.open();
      await flush();
      await setDialog(true);
      expect(roleOf('u2')).toBe('editor');
    });

    it('somebody invited here has left: says so, takes them off, and the next try works', async () => {
      await mountHost();
      await setDialog(true);
      await search('grace');
      await click(q('[data-invite="u3"]'));
      await change(q<HTMLSelectElement>('[data-person="u2"] select')!, 'editor');
      rosterAll = roster.slice(0, 2);
      refusal = { error: 'Not a member of this workspace', code: 'not_in_workspace', user_ids: ['u3'] };
      await click(q('[data-testid="share-done"]'));
      expect(toasts()).toEqual(['Someone on this list is no longer in this workspace. We took them off. Try again.']);
      expect(q('[data-person="u3"]')).toBeNull();
      await search('grace');
      expect(q('[data-invite="u3"]')).toBeNull(); // the names were read again
      refusal = null;
      await click(q('[data-testid="share-done"]'));
      expect(bodies()[1]).toMatchObject({ members: [person('u2', 'editor')], base: [person('u2')] });
    });
  });

  it('while a save runs every control is off and says so, the focus stays on Done, and pressing it again sends nothing', async () => {
    members = [person('u2'), { principal_type: 'workspace', principal_id: 'ws_1', role: 'viewer' }];
    await mountHost();
    await setDialog(true);
    await search('grace');
    const done = () => q<HTMLButtonElement>('[data-testid="share-done"]')!;
    const controls = () => [...document.body.querySelectorAll<HTMLInputElement>('[data-testid="share-dialog"] :is(input, select, button)')].filter((c) => c !== (done() as Element));
    expect(controls().filter((c) => c.disabled)).toEqual([]);
    done().focus();
    let fail!: (e: Error) => void;
    heldSave = new Promise((_, reject) => { fail = reject; });
    await click(done());
    expect(controls().length).toBeGreaterThan(4);
    expect(controls().filter((c) => !c.disabled).map((c) => c.outerHTML)).toEqual([]);
    // Not `disabled`: a button that is switched off that way loses the focus it has.
    expect(done().disabled).toBe(false);
    expect(done().getAttribute('aria-disabled')).toBe('true');
    expect(done().getAttribute('aria-busy')).toBe('true');
    expect(document.activeElement).toBe(done());
    await click(done());
    expect(bodies()).toHaveLength(1);

    fail(new Error('offline'));
    await flush();
    expect(controls().filter((c) => c.disabled)).toEqual([]);
    expect(done().getAttribute('aria-disabled')).not.toBe('true');
    expect(done().hasAttribute('aria-busy')).toBe(false);
    expect(document.activeElement).toBe(done());
    heldSave = null;
    await click(done());
    expect(bodies()).toHaveLength(2);
    expect(q('[data-testid="share-dialog"]')).toBeNull();
  });

  it('Done is off, for the keyboard too, until the list is there', async () => {
    held = new Promise(() => {});
    await mountHost();
    await setDialog(true);
    expect(q<HTMLButtonElement>('[data-testid="share-done"]')!.disabled).toBe(true);
  });
});
