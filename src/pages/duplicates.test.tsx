import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const toasts: { kind: string; title: string; body?: string }[] = [];
vi.mock('@/lib/toast', () => ({
  toast: {
    info: (title: string, body?: string) => toasts.push({ kind: 'info', title, body }),
    error: (title: string, body?: string) => toasts.push({ kind: 'error', title, body }),
    success: (title: string, body?: string) => toasts.push({ kind: 'success', title, body }),
  },
}));

const { default: DuplicatesPage } = await import('./duplicates');
const { useWorkspace } = await import('@/stores/workspace');
const { ApiError } = await import('@/api/client');

/** The server: which files are live, by the content they hold, and which ones this person may not delete. */
let live: Record<string, string>;
let notMine: Set<string>;
let sent: string[][];
let deleteFails: unknown;
let listFails: unknown;

const listing = () => {
  const byContent = new Map<string, string[]>();
  for (const [id, content] of Object.entries(live)) byContent.set(content, [...(byContent.get(content) ?? []), id]);
  const groups = [...byContent].filter(([, ids]) => ids.length > 1).map(([content, ids]) => ({
    content_hash: content, size_bytes: 1000, count: ids.length, wasted_bytes: (ids.length - 1) * 1000,
    files: ids.map((id, i) => ({
      id, name: `${id}.pdf`, folder_id: null, folder_path: null, created_at: 1_700_000_000 - i,
      uploaded_by: 'u1', uploader_name: 'Ada', mime_type: 'application/pdf', extension: '.pdf',
    })),
  }));
  return { ok: true, groups, total_groups: groups.length, total_wasted_bytes: 1000, scanning: { pending: 0 } };
};

const server = async (path: string, init?: RequestInit) => {
  if (path.startsWith('/api/duplicates')) {
    if (listFails) throw listFails;
    return listing();
  }
  if (path === '/api/files/batch-delete') {
    const { file_ids: ids } = JSON.parse(String(init?.body)) as { file_ids: string[] };
    sent.push(ids);
    if (deleteFails) throw deleteFails;
    const moved = ids.filter((id) => id in live && !notMine.has(id));
    for (const id of moved) delete live[id];
    return { ok: true, deleted: moved.length, deleted_ids: moved, folders_deleted: 0 };
  }
  throw new Error(`unexpected request ${path}`);
};

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let queryClient: QueryClient;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // Base UI's Checkbox re-dispatches a click as a PointerEvent; jsdom has none.
  const w = window as unknown as { PointerEvent?: typeof MouseEvent; MouseEvent: typeof MouseEvent };
  w.PointerEvent ??= w.MouseEvent;
  useWorkspace.setState({ activeId: 'ws_1' });
});

beforeEach(() => {
  live = { a_new: 'A', a_old: 'A', b_new: 'B', b_old: 'B' };
  notMine = new Set();
  sent = [];
  deleteFails = undefined;
  listFails = undefined;
  apiMock.mockImplementation(server);
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  apiMock.mockReset();
  toasts.length = 0;
  document.body.innerHTML = '';
});

const settle = async () => {
  for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};

async function render() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<QueryClientProvider client={queryClient}><MemoryRouter><DuplicatesPage /></MemoryRouter></QueryClientProvider>);
  });
  await settle();
}

const click = async (el: Element | null | undefined, what: string) => {
  expect(el, what).toBeTruthy();
  await act(async () => { (el as HTMLElement).click(); });
  await settle();
};
const dialog = () => document.querySelector('[role="dialog"]');
const rowOf = (id: string) => [...container!.querySelectorAll('div')].filter((d) => d.textContent?.startsWith(`${id}.pdf`)).pop();
const tick = (id: string) => click(rowOf(id)?.querySelector('input, [role="checkbox"]'), `the box of ${id}`);
/** The button in the page header; undefined while nothing is selected. */
const moveButton = () => [...container!.querySelectorAll('button')].find((b) => /^Move \d+ to trash$/.test(b.textContent ?? ''));
const allButNewest = () => click([...container!.querySelectorAll('button')].find((b) => b.textContent === 'Select all but newest'), 'Select all but newest');
const confirm = () => click([...(dialog()?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'Move to trash'), 'the confirm button');

describe('Duplicates page', () => {
  it('moves the selected copies after one question, and says so', async () => {
    await render();
    await allButNewest();
    await click(moveButton(), 'the move button');
    expect(dialog()?.textContent).toContain('Move 2 files to trash?');
    expect(dialog()?.textContent).not.toContain('EVERY copy');
    await confirm();
    expect(sent).toEqual([['a_old', 'b_old']]);
    expect(toasts).toEqual([{ kind: 'success', title: 'Moved to trash', body: '2 files moved to trash.' }]);
    expect(dialog()).toBeNull();
    expect(moveButton()).toBeUndefined();
  });

  it('does not say "moved" when the server moved nothing', async () => {
    notMine = new Set(['a_old', 'b_old']);
    await render();
    await allButNewest();
    await click(moveButton(), 'the move button');
    await confirm();
    expect(sent).toEqual([['a_old', 'b_old']]);
    expect(toasts).toEqual([{ kind: 'error', title: 'Delete failed', body: 'The selected files could not be moved to trash.' }]);
  });

  it('says how many went and how many did not', async () => {
    notMine = new Set(['b_old']);
    await render();
    await allButNewest();
    await click(moveButton(), 'the move button');
    await confirm();
    expect(toasts).toEqual([{ kind: 'error', title: 'Some items could not be deleted', body: '1 deleted, 1 failed.' }]);
  });

  it('forgets a selected copy that is no longer in the list', async () => {
    await render();
    await allButNewest();
    delete live.b_new; // trashed on another device: b_old is not a duplicate any more
    await act(async () => { await queryClient.invalidateQueries(); });
    await settle();
    expect(moveButton()?.textContent).toBe('Move 1 to trash');
    await click(moveButton(), 'the move button');
    expect(dialog()?.textContent).toContain('Move 1 file to trash?');
    await confirm();
    expect(sent).toEqual([['a_old']]);
    expect(live).toHaveProperty('b_old');
    expect(toasts).toEqual([{ kind: 'success', title: 'Moved to trash', body: '1 file moved to trash.' }]);
  });

  it('warns when the copy that was to stay has gone since the page was opened', async () => {
    live = { a_new: 'A', a_mid: 'A', a_old: 'A' };
    await render();
    await allButNewest();
    delete live.a_new;
    await click(moveButton(), 'the move button');
    expect(dialog()?.textContent).toContain('In 1 group you selected EVERY copy');
  });

  it('asks again instead of sending when the copy that was to stay goes while the question is open', async () => {
    live = { a_new: 'A', a_mid: 'A', a_old: 'A' };
    await render();
    await allButNewest();
    await click(moveButton(), 'the move button');
    expect(dialog()?.textContent).not.toContain('EVERY copy');
    delete live.a_new;
    await confirm();
    expect(sent).toEqual([]);
    expect(toasts).toEqual([]);
    expect(dialog()?.textContent).toContain('In 1 group you selected EVERY copy');
    // The person reads it, and may still want it.
    await act(async () => { await new Promise((r) => setTimeout(r, 600)); });
    await confirm();
    expect(sent).toEqual([['a_mid', 'a_old']]);
  });

  it('sends nothing, and says so, when nothing of the selection is left', async () => {
    await render();
    await tick('b_old');
    delete live.b_old;
    await click(moveButton(), 'the move button');
    expect(dialog()).toBeNull();
    expect(sent).toEqual([]);
    expect(toasts).toEqual([{ kind: 'error', title: 'Delete failed', body: 'The selected files could not be moved to trash.' }]);
    // A new selection starts from nothing, without the old question.
    await tick('a_old');
    expect(dialog()).toBeNull();
    expect(moveButton()?.textContent).toBe('Move 1 to trash');
  });

  it('keeps the selection and gives the reason when the request fails', async () => {
    deleteFails = new ApiError(403, JSON.stringify({ ok: false, error: 'This file is locked and cannot be deleted' }));
    await render();
    await allButNewest();
    await click(moveButton(), 'the move button');
    await confirm();
    expect(toasts).toEqual([{ kind: 'error', title: 'Delete failed', body: 'This file is locked and cannot be deleted' }]);
    expect(moveButton()?.textContent).toBe('Move 2 to trash');
  });

  it('sends nothing while the list cannot be read', async () => {
    await render();
    await allButNewest();
    listFails = new TypeError('Failed to fetch');
    await click(moveButton(), 'the move button');
    await confirm();
    expect(sent).toEqual([]);
    expect(toasts).toEqual([{ kind: 'error', title: 'Delete failed', body: 'The selected files could not be moved to trash.' }]);
    expect(moveButton()?.textContent).toBe('Move 2 to trash');
  });
});

/** The page with its question open, and from then on a clock that only moves when told to. */
async function openQuestion() {
  await render();
  await allButNewest();
  await click(moveButton(), 'the move button');
  vi.useFakeTimers();
}
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
/** From now on every list takes this long. */
const listTakes = (ms: number) => apiMock.mockImplementation(async (path: string, init?: RequestInit) => {
  if (path.startsWith('/api/duplicates')) await new Promise((r) => setTimeout(r, ms));
  return server(path, init);
});
/** A click where the button of that name is at this moment, if it is there. */
const press = (name: string) => act(async () => { [...(dialog()?.querySelectorAll('button') ?? [])].find((b) => b.textContent === name)?.click(); });

describe('Duplicates page, a question that takes the place of another one', () => {
  beforeEach(() => { live = { a_new: 'A', a_mid: 'A', a_old: 'A' }; });
  afterEach(() => { vi.useRealTimers(); });

  it.each([[60, 150], [100, 200], [200, 250], [250, 200], [20, 500]])(
    'a double click does not answer it (list after %i ms, second click after %i ms)',
    async (listMs, gapMs) => {
      await openQuestion();
      delete live.a_new;
      listTakes(listMs);
      await press('Move to trash');
      await wait(gapMs);
      await press('Move to trash');
      await wait(1000);
      expect(sent).toEqual([]);
      expect(dialog()?.textContent).toContain('In 1 group you selected EVERY copy');
      // Read by now, and answered.
      await press('Move to trash');
      await wait(1000);
      expect(sent).toEqual([['a_mid', 'a_old']]);
    },
  );

  it('nor does a second click that lands on Cancel, or a second Escape', async () => {
    await openQuestion();
    delete live.a_new;
    listTakes(60);
    await press('Move to trash');
    await wait(150);
    await press('Cancel');
    await act(async () => { dialog()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await wait(1000);
    expect(dialog()?.textContent).toContain('In 1 group you selected EVERY copy');
    await press('Cancel');
    await wait(1000);
    expect(dialog()).toBeNull();
    expect(sent).toEqual([]);
  });

  it('a click right after the list changed under the open question does not answer it', async () => {
    await render();
    await allButNewest();
    delete live.a_new;
    vi.useFakeTimers();
    listTakes(300);
    await act(async () => { moveButton()!.click(); });
    await wait(250);
    expect(dialog()?.textContent).not.toContain('EVERY copy');
    await wait(100);
    expect(dialog()?.textContent).toContain('In 1 group you selected EVERY copy');
    await press('Move to trash');
    await wait(1000);
    expect(sent).toEqual([]);
    await press('Move to trash');
    await wait(1000);
    expect(sent).toEqual([['a_mid', 'a_old']]);
  });

  it('the first question is answered at once, also when the same list came again just before', async () => {
    await render();
    await allButNewest();
    vi.useFakeTimers();
    listTakes(300);
    await act(async () => { moveButton()!.click(); });
    await press('Move to trash');
    await wait(300);
    expect(sent).toEqual([['a_mid', 'a_old']]);

    live = { b_new: 'B', b_old: 'B' };
    await wait(1000);
    await act(async () => { [...container!.querySelectorAll('button')].find((b) => b.textContent === 'Select all but newest')!.click(); });
    await act(async () => { moveButton()!.click(); });
    await wait(301);
    await press('Move to trash');
    await wait(300);
    expect(sent).toEqual([['a_mid', 'a_old'], ['b_old']]);
  });
});

describe('Duplicates page, the check before the files go', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('gives up when no list comes, says so, and sends nothing when it comes after all', async () => {
    await openQuestion();
    let answer = () => {};
    let signal: AbortSignal | null | undefined;
    apiMock.mockImplementation((path: string, init?: RequestInit) => {
      if (!path.startsWith('/api/duplicates')) return server(path, init);
      signal = init?.signal;
      return new Promise((resolve) => { answer = () => resolve(listing()); });
    });
    await press('Move to trash');
    await wait(14_000);
    expect(toasts).toEqual([]);
    expect(moveButton()?.disabled).toBe(true);
    await wait(2_000);
    expect(toasts).toEqual([{ kind: 'error', title: 'Delete failed', body: "Can't reach the server. Check your connection and try again." }]);
    expect(signal?.aborted).toBe(true);
    // The selection is still there, to try again.
    expect(moveButton()?.textContent).toBe('Move 2 to trash');
    expect(moveButton()?.disabled).toBe(false);
    answer();
    await wait(1000);
    expect(sent).toEqual([]);
    expect(toasts).toHaveLength(1);
    expect(dialog()).toBeNull();
  });

  it('a slow list is waited for', async () => {
    await openQuestion();
    listTakes(12_000);
    await press('Move to trash');
    await wait(12_000);
    expect(sent).toEqual([['a_old', 'b_old']]);
    expect(toasts).toEqual([{ kind: 'success', title: 'Moved to trash', body: '2 files moved to trash.' }]);
    await wait(10_000);
    expect(toasts).toHaveLength(1);
  });

  const leave = () => { act(() => root!.unmount()); root = null; };

  it('says that nothing was moved when the page was left meanwhile and there is another question to ask', async () => {
    live = { a_new: 'A', a_mid: 'A', a_old: 'A' };
    await openQuestion();
    delete live.a_new;
    listTakes(100);
    await press('Move to trash');
    leave();
    await wait(1000);
    expect(sent).toEqual([]);
    expect(toasts).toEqual([{ kind: 'error', title: 'Delete failed', body: 'The selected files could not be moved to trash.' }]);
  });

  it('moves what was confirmed when the page was left meanwhile, and says so', async () => {
    await openQuestion();
    listTakes(100);
    await press('Move to trash');
    leave();
    await wait(1000);
    expect(sent).toEqual([['a_old', 'b_old']]);
    expect(toasts).toEqual([{ kind: 'success', title: 'Moved to trash', body: '2 files moved to trash.' }]);
  });

  it('says that the server cannot be reached when the page was left and no list comes', async () => {
    await openQuestion();
    listTakes(60_000);
    await press('Move to trash');
    leave();
    await wait(16_000);
    expect(toasts).toEqual([{ kind: 'error', title: 'Delete failed', body: "Can't reach the server. Check your connection and try again." }]);
    expect(sent).toEqual([]);
  });
});
