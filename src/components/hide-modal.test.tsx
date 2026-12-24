import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
const api = vi.hoisted(() => vi.fn());
vi.mock('@/api/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/client')>()), api }));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { ApiError } from '@/api/client';
import { toast } from '@/lib/toast';
import { useSession } from '@/stores/session';
import { useWorkspace } from '@/stores/workspace';
import { HideModal } from './hide-modal';

/**
 * An album's home folder is hidden in the album-only mode 'only_users', which
 * the hide doors never accept. The dialog explains it and keeps Apply off
 * until another mode is picked, so it never posts that mode back (a 400).
 */
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // Base UI's Radio re-dispatches a click as a PointerEvent; jsdom has none.
  const w = window as unknown as { PointerEvent?: typeof MouseEvent; MouseEvent: typeof MouseEvent };
  if (!w.PointerEvent) w.PointerEvent = w.MouseEvent;
});

const NOTICE = 'This folder belongs to an album.';

describe('HideModal', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;
  afterEach(() => {
    if (root) act(() => root!.unmount());
    container?.remove();
    root = null;
    container = null;
    api.mockReset();
  });

  async function open(hiddenMode: string) {
    api.mockImplementation(async (ep: string, init?: { method?: string }) => {
      if (init?.method === 'POST') return { ok: true };
      if (ep.endsWith('/hide')) return { ok: true, hidden_mode: hiddenMode, rules: [] };
      return { ok: true, members: [], roles: [] };
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(<HideModal open target={{ id: 'fo_1', name: 'Holiday', type: 'folder' }} onClose={() => {}} onDone={() => {}} />);
    });
    await act(async () => {});
  }
  const dialog = () => document.body.querySelector('[data-slot="dialog-content"]')!;
  const apply = () => Array.from(dialog().querySelectorAll('button')).find((b) => b.textContent?.includes('Apply'))!;

  it('explains an album folder and does not post its mode back', async () => {
    await open('only_users');
    expect(dialog().textContent).toContain(NOTICE);
    expect(apply().disabled).toBe(true);
    // Picking another mode turns Apply on.
    // The second option, "Hidden from everybody".
    const everyone = dialog().querySelectorAll<HTMLElement>('[role="radio"]')[1];
    expect(everyone).toBeTruthy();
    await act(async () => { everyone.click(); });
    expect(apply().disabled).toBe(false);
    await act(async () => { apply().click(); });
    const post = api.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(JSON.parse(post![1].body)).toEqual({ hidden_mode: 'everyone' });
  });

  it('shows no notice for an ordinary folder', async () => {
    await open('none');
    expect(dialog().textContent).not.toContain(NOTICE);
    expect(apply().disabled).toBe(false);
  });
});

/**
 * The saved visibility is the one thing the dialog must know before it may
 * write. It used to be read in one bundle with the member and role lists, so a
 * role that may hide files but not open the Team page lost all three: the
 * dialog said "Visible", and Apply made the hidden file visible to everyone.
 */
describe('HideModal reads the saved visibility on its own', () => {
  type Target = { id: string; name: string; type: 'file' | 'folder' };
  type Answer = () => Promise<unknown>;
  const FILE: Target = { id: 'fi_1', name: 'Salaries.xlsx', type: 'file' };
  const FOLDER: Target = { id: 'fo_1', name: 'Payroll', type: 'folder' };
  const MEMBERS = [
    { user_id: 'u_me', name: 'Me', email: 'me@x.test', role_id: 'r_admin', is_you: true },
    { user_id: 'u_2', name: 'Bora', email: 'bora@x.test', role_id: 'r_member', is_you: false },
    { user_id: 'u_3', name: 'Cem', email: 'cem@x.test', role_id: 'r_member', is_you: false },
  ];
  const ROLES = [{ id: 'r_admin', name: 'Admin' }, { id: 'r_member', name: 'Member' }];
  const refused = (error: string): Answer => () => Promise.reject(new ApiError(403, JSON.stringify({ ok: false, error })));
  const answers = {
    state: (async () => ({ ok: true, hidden_mode: 'users', rules: [{ target_id: 'u_2' }, { target_id: 'u_3' }] })) as Answer,
    team: (async () => ({ ok: true, members: MEMBERS })) as Answer,
    roles: (async () => ({ ok: true, roles: ROLES })) as Answer,
    save: (async () => ({ ok: true })) as Answer,
  };
  let posts: { path: string; body: Record<string, unknown> }[] = [];
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  /** Each read answers as told, and ends when it is aborted, like a real one. */
  function wire(over: Partial<Record<'state' | 'team' | 'roles' | 'save', (path: string) => Promise<unknown>>> = {}) {
    const a = { ...answers, ...over };
    posts = [];
    api.mockImplementation((path: string, init?: { method?: string; body?: string; signal?: AbortSignal }) => {
      if (init?.method === 'POST') {
        posts.push({ path, body: JSON.parse(init.body ?? '{}') as Record<string, unknown> });
        return a.save(path);
      }
      const read = path.endsWith('/hide') ? a.state : path.startsWith('/api/team') ? a.team : a.roles;
      return new Promise((resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        read(path).then(resolve, reject);
      });
    });
  }
  async function show(target: Target | null) {
    if (!root) {
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    }
    await act(async () => {
      root!.render(<HideModal open={!!target} target={target} onClose={() => {}} onDone={() => {}} />);
    });
    await act(async () => {});
  }
  afterEach(() => {
    if (root) act(() => root!.unmount());
    container?.remove();
    root = null;
    container = null;
    api.mockReset();
    vi.useRealTimers();
    act(() => { useSession.setState({ workspaces: null }); });
  });

  const dialog = () => document.body.querySelector('[data-slot="dialog-content"]')!;
  const button = (text: string) => [...dialog().querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
  const apply = () => button('Apply')!;
  const radios = () => [...dialog().querySelectorAll<HTMLElement>('[role="radio"]')];
  /** 0 Visible, 1 everybody, 2 specific users, 3 specific roles. */
  const checked = () => radios().findIndex((r) => r.getAttribute('aria-checked') === 'true');
  const pick = (n: number) => act(async () => { radios()[n]!.click(); });
  const row = (text: string) => [...dialog().querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes(text));

  it.each([
    ['the role list', { roles: refused("You don't have permission to view roles") }],
    ['the member list', { team: refused("You don't have permission to view team members") }],
    ['both lists', { team: refused('no'), roles: refused('no') }],
  ] as const)('keeps a hidden file hidden from the same people when %s is refused', async (_what, over) => {
    wire(over);
    await show(FILE);
    const shown = { mode: checked(), text: dialog().textContent };
    await act(async () => { apply().click(); });
    expect(posts).toEqual([{ path: '/api/files/fi_1/hide', body: { hidden_mode: 'users', targets: ['u_2', 'u_3'] } }]);
    expect(shown.mode).toBe(2);
    expect(shown.text).toContain('2 selected');
  });

  it('still lets a role without the member list change what needs no names', async () => {
    wire({ team: refused('no'), roles: refused('no') });
    await show(FOLDER);
    await pick(1);
    await act(async () => { apply().click(); });
    expect(posts).toEqual([{ path: '/api/folders/fo_1/hide', body: { hidden_mode: 'everyone' } }]);
  });

  it('shows the list that did load, and says why the other is empty', async () => {
    let teamWorks = false;
    wire({ team: () => (teamWorks ? answers.team() : refused("You don't have permission to view team members")()) });
    await show(FILE);
    const failed = () => dialog().querySelector('[data-testid="error-state"]');
    expect(failed()!.textContent).toContain("You don't have permission to view team members");
    expect(dialog().textContent).not.toContain('No members found');
    await pick(3);
    expect(row('Member')).toBeTruthy();
    expect(failed()).toBeNull();

    // Try again fills the list and leaves what was picked meanwhile alone.
    await pick(2);
    teamWorks = true;
    await act(async () => { row('Try again')!.click(); });
    expect(row('Bora')).toBeTruthy();
    expect(checked()).toBe(2);
    expect(dialog().textContent).toContain('2 selected');
  });

  it('puts the saved people back when the saved mode is picked again', async () => {
    wire({ team: refused('no') });
    await show(FILE);
    await pick(1);
    await pick(2);
    await act(async () => { apply().click(); });
    expect(posts.map((p) => p.body)).toEqual([{ hidden_mode: 'users', targets: ['u_2', 'u_3'] }]);
  });

  it('keeps your own role out of reach when the member list, which names it, is refused', async () => {
    act(() => {
      useWorkspace.setState({ activeId: 'ws_1' });
      useSession.setState({ workspaces: [{ id: 'ws_1', role_id: 'r_admin' }] as never });
    });
    wire({ team: refused('no') });
    await show(FILE);
    await pick(3);
    expect(row('Admin')!.disabled).toBe(true);
    expect(row('Member')!.disabled).toBe(false);
  });

  it.each([['file', FILE, '/api/files/fi_1/hide'], ['folder', FOLDER, '/api/folders/fo_1/hide']] as const)(
    'offers Try again, and no Apply, when the visibility of a %s cannot be read', async (_kind, target, path) => {
      let works = false;
      wire({ state: () => (works ? answers.state() : Promise.reject(new TypeError('Failed to fetch'))) });
      await show(target);
      expect(radios()).toHaveLength(0);
      expect(apply().disabled).toBe(true);
      expect(dialog().textContent).toContain("Can't reach the server. Check your connection and try again.");
      await act(async () => { apply().click(); });
      expect(posts).toEqual([]);

      works = true;
      await act(async () => { button('Try again')!.click(); });
      expect(checked()).toBe(2);
      expect(apply().disabled).toBe(false);
      await act(async () => { apply().click(); });
      expect(posts).toEqual([{ path, body: { hidden_mode: 'users', targets: ['u_2', 'u_3'] } }]);
    });

  it('never carries the last item over to one that cannot be read', async () => {
    wire({ state: (path) => (path.includes('fi_1') ? answers.state() : refused('Access denied')()) });
    await show(FILE);
    expect(checked()).toBe(2);
    await show(null);
    await show(FOLDER);
    expect(radios()).toHaveLength(0);
    expect(dialog().textContent).toContain('Access denied');
    expect(apply().disabled).toBe(true);
  });

  it('drops a slow answer for the item that was open before', async () => {
    let answerFirst!: () => void;
    const first = new Promise<void>((r) => { answerFirst = r; });
    wire({
      state: async (path) => {
        if (path.includes('fi_1')) { await first; return answers.state(); }
        return { ok: true, hidden_mode: 'everyone', rules: [] };
      },
    });
    await show(FILE);
    await show(FOLDER);
    expect(checked()).toBe(1);
    await act(async () => { answerFirst(); });
    expect(checked()).toBe(1);
  });

  it('turns a visibility read that never answers into an error instead of an endless spinner', async () => {
    vi.useFakeTimers();
    wire({ state: () => new Promise(() => {}) });
    await show(FILE);
    expect(apply().disabled).toBe(true);
    expect(button('Try again')).toBeUndefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(button('Try again')).toBeTruthy();
    expect(apply().disabled).toBe(true);
  });

  it('does not wait for a member list that never answers', async () => {
    wire({ team: () => new Promise(() => {}) });
    await show(FILE);
    expect(checked()).toBe(2);
    expect(apply().disabled).toBe(false);
  });

  // The server says what is wrong and what to do about it, a list that is too
  // long for one item, say. Only a save that got no answer has no reason to show.
  it.each([
    ['the reason the server gives', () => Promise.reject(new ApiError(400, JSON.stringify({ ok: false, error: 'You can hide this from up to 200 people.' }))), 'You can hide this from up to 200 people.'],
    ['its own sentence without an answer', () => Promise.reject(new TypeError('Failed to fetch')), 'Failed to update visibility'],
  ] as const)('shows %s when a save fails, and keeps the choice', async (_what, save, sentence) => {
    wire({ save });
    await show(FILE);
    await act(async () => { row('Cem')!.click(); });
    await act(async () => { apply().click(); });
    expect(posts.map((p) => p.body)).toEqual([{ hidden_mode: 'users', targets: ['u_2'] }]);
    expect(dialog().textContent).toContain(sentence);
    expect(dialog().textContent).not.toContain('Failed to fetch');
    expect(checked()).toBe(2);
    expect(dialog().textContent).toContain('1 selected');
    expect(apply().disabled).toBe(false);
  });
});

/**
 * The dialog can be closed while Apply runs, and opened for another item. The
 * answer for the first one must not close that dialog, nor show its error there.
 */
describe('HideModal closed before Apply was done', () => {
  type Target = { id: string; name: string; type: 'file' | 'folder' };
  const A: Target = { id: 'fi_a', name: 'Salaries.xlsx', type: 'file' };
  const B: Target = { id: 'fo_b', name: 'Payroll', type: 'folder' };
  /** What the server says. The dialog shows it, while the note after a closed one says which item it was about. */
  const REASON = 'You can hide this from up to 200 people.';
  let saved: Record<string, string>;
  let posts: { path: string; body: { hidden_mode: string }; answer: (r: unknown) => Promise<void>; refuse: () => Promise<void> }[];
  let show!: (target: Target | null) => Promise<void>;
  const onClose = vi.fn();
  const onDone = vi.fn();
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeEach(async () => {
    saved = {};
    posts = [];
    onClose.mockClear();
    onDone.mockClear();
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.error).mockClear();
    api.mockImplementation((path: string, init?: { method?: string; body?: string }) => {
      if (init?.method !== 'POST') return Promise.resolve({ ok: true, hidden_mode: saved[path] ?? 'none', rules: [], members: [], roles: [] });
      return new Promise((resolve, reject) => {
        const body = JSON.parse(init.body ?? '{}') as { hidden_mode: string };
        posts.push({
          path,
          body,
          answer: (r) => act(async () => { saved[path] = body.hidden_mode; resolve(r); }),
          refuse: () => act(async () => { reject(new ApiError(403, JSON.stringify({ ok: false, error: REASON }))); }),
        });
      });
    });
    let setTarget!: (target: Target | null) => void;
    function Host() {
      const [target, set] = useState<Target | null>(null);
      setTarget = set;
      return <HideModal open={!!target} target={target} onClose={() => { onClose(); set(null); }} onDone={onDone} />;
    }
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root!.render(<Host />); });
    show = async (target) => { await act(async () => { setTarget(target); }); await act(async () => {}); };
  });
  afterEach(() => {
    if (root) act(() => root!.unmount());
    container?.remove();
    root = null;
    container = null;
    api.mockReset();
  });

  const dialog = () => document.body.querySelector('[data-slot="dialog-content"]');
  const button = (text: string) => [...dialog()!.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;
  const press = (text: string) => act(async () => { button(text).click(); });
  const radios = () => [...dialog()!.querySelectorAll<HTMLElement>('[role="radio"]')];
  const checked = () => radios().findIndex((r) => r.getAttribute('aria-checked') === 'true');
  const pick = (n: number) => act(async () => { radios()[n]!.click(); });
  const FAILED = 'Failed to update visibility';

  it('leaves the dialog of the next item open, with what was picked there', async () => {
    await show(A);
    await pick(1);
    await press('Apply');
    await press('Cancel');
    await show(B);
    await pick(1);
    await posts[0]!.answer({ ok: true });
    expect(dialog()!.textContent).toContain('Hide folder');
    expect(checked()).toBe(1);
    // The first item is hidden now: that is said, and the list is read again.
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);

    await press('Apply');
    expect(posts.map((p) => [p.path, p.body.hidden_mode])).toEqual([['/api/files/fi_a/hide', 'everyone'], ['/api/folders/fo_b/hide', 'everyone']]);
    await posts[1]!.answer({ ok: true });
    expect(dialog()).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('lets the next item be applied while the first one still runs, each with an end of its own', async () => {
    await show(A);
    await pick(1);
    await press('Apply');
    await press('Cancel');
    await show(B);
    expect(button('Apply').disabled).toBe(false);
    await pick(1);
    await press('Apply');
    expect(posts).toHaveLength(2);
    await posts[0]!.answer({ ok: true });
    expect(button('Apply').disabled).toBe(true);
    await posts[1]!.answer({ ok: true });
    expect(dialog()).toBeNull();
  });

  it.each([
    ['is refused', (n: number) => posts[n]!.refuse()],
    ['answers that it failed', (n: number) => posts[n]!.answer({ ok: false, error: FAILED })],
  ])('names the first item outside the dialog when it %s, and shows no error for the next one', async (_what, end) => {
    await show(A);
    await pick(1);
    await press('Apply');
    await press('Cancel');
    await show(B);
    await end(0);
    expect(dialog()!.textContent).toContain('Hide folder');
    expect(dialog()!.textContent).not.toContain(FAILED);
    expect(vi.mocked(toast.error).mock.calls).toEqual([[FAILED, 'Salaries.xlsx']]);
    expect(onDone).not.toHaveBeenCalled();
  });

  it.each([
    ['worked', (n: number) => posts[n]!.answer({ ok: true }), 1],
    ['failed', (n: number) => posts[n]!.refuse(), 0],
  ])('reads the visibility of the same item only once the change that runs has %s', async (_what, end, mode) => {
    await show(A);
    await pick(1);
    await press('Apply');
    await press('Cancel');
    await show(A);
    // Read now, it would be the state from before, and Apply would put that back.
    expect(radios()).toHaveLength(0);
    expect(button('Apply').disabled).toBe(true);
    await end(0);
    await act(async () => {});
    expect(checked()).toBe(mode);
    expect(button('Apply').disabled).toBe(false);
  });

  it('says that the visibility cannot be read when the change that runs never ends', async () => {
    vi.useFakeTimers();
    try {
      await show(A);
      await press('Apply');
      await press('Cancel');
      await show(A);
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      expect(dialog()!.textContent).toContain("Can't reach the server. Check your connection and try again.");
      expect(button('Apply').disabled).toBe(true);
      await posts[0]!.answer({ ok: true });
      await press('Try again');
      expect(checked()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says that it failed when the dialog was closed and nothing else opened', async () => {
    await show(A);
    await pick(1);
    await press('Apply');
    await press('Cancel');
    await posts[0]!.refuse();
    expect(vi.mocked(toast.error).mock.calls).toEqual([[FAILED, 'Salaries.xlsx']]);
    await show(B);
    expect(dialog()!.textContent).not.toContain(FAILED);
  });

  it('keeps the error in the dialog as long as that is open, and closes once it worked', async () => {
    await show(A);
    await pick(1);
    await press('Apply');
    await posts[0]!.refuse();
    expect(dialog()!.textContent).toContain(REASON);
    expect(toast.error).not.toHaveBeenCalled();
    expect(button('Apply').disabled).toBe(false);
    await press('Apply');
    await posts[1]!.answer({ ok: true });
    expect(dialog()).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
