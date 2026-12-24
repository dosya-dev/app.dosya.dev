import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const comment = {
  id: 'c1', file_id: 'f1', folder_id: null, workspace_id: 'ws_1', user_id: 'u2', parent_id: null,
  body: 'see @Ada Lovelace here', is_edited: 0, created_at: 1_700_000_000, updated_at: 1_700_000_000,
  user_name: 'Bob', user_email: 'b@x.dev', user_avatar: null,
  anchor_ms: 42_000, anchor_page: null, anchor_version: 1,
  mention_user_ids: '["u3"]', mentions: [{ id: 'u3', name: 'Ada Lovelace' }],
};
vi.mock('@/components/comments/api', () => ({
  listComments: vi.fn(async () => [comment]),
  postComment: vi.fn(),
  editComment: vi.fn(),
  deleteComment: vi.fn(),
  searchMentionable: vi.fn(async () => []),
}));

const { default: CommentsPage } = await import('./comments');
const commentsApi = await import('@/components/comments/api');
const { useWorkspace } = await import('@/stores/workspace');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  useWorkspace.setState({ activeId: 'ws_1' });
});

describe('CommentsPage', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;
  afterEach(() => {
    if (root) act(() => root!.unmount());
    container?.remove();
    root = null; container = null;
    apiMock.mockReset();
  });

  it('renders mentions, an anchor chip into the viewer, and highlights ?comment', async () => {
    apiMock.mockImplementation((path: string) => Promise.resolve(
      path.startsWith('/api/me')
        ? { user: { id: 'u1', name: 'Me', email: 'm@x.dev', avatar_url: null } }
        : path.startsWith('/api/files')
          ? { ok: true, files: [] }
          : { ok: true },
    ));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/comments?file_id=f1&comment=c1']}><CommentsPage /></MemoryRouter>,
      );
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(container.querySelector('[data-mention]')?.textContent).toBe('@Ada Lovelace');
    expect(container.querySelector('a[href="/files?view=f1&tab=comments&comment=c1&t=42000"]')).not.toBeNull();
    expect(container.querySelector('#comment-c1')?.className).toContain('ring-2');
  });

  // Bounty report 2026-12-20 (ct_2V3m): file_id from the URL built the preview
  // <img> and the raw/download links, so a crafted link fired a credentialed GET
  // to any API path without a click.
  it('ignores a file_id that is not an id: no request, image or link built from it', async () => {
    apiMock.mockImplementation((path: string) => Promise.resolve(
      path.startsWith('/api/me')
        ? { user: { id: 'u1', name: 'Me', email: 'm@x.dev', avatar_url: null } }
        : { ok: true, files: [] },
    ));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/comments?file_id=..%2F..%2Fauth%2Flogout%23&name=x.png']}><CommentsPage /></MemoryRouter>,
      );
      await new Promise((r) => setTimeout(r, 0));
    });
    const urls = [...container.querySelectorAll('[src],[href]')].map((el) => el.getAttribute('src') ?? el.getAttribute('href') ?? '');
    expect(urls.filter((u) => u.includes('logout') || u.includes('..'))).toEqual([]);
    expect(apiMock.mock.calls.map((c) => String(c[0])).filter((p) => p.includes('logout') || p.includes('..'))).toEqual([]);
    expect(vi.mocked(commentsApi.listComments)).not.toHaveBeenCalledWith('../../auth/logout#', expect.anything());
  });

  it('Reply focuses the composer', async () => {
    apiMock.mockImplementation((path: string) => Promise.resolve(
      path.startsWith('/api/me')
        ? { user: { id: 'u1', name: 'Me', email: 'm@x.dev', avatar_url: null } }
        : path.startsWith('/api/files')
          ? { ok: true, files: [] }
          : { ok: true },
    ));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(<MemoryRouter initialEntries={['/comments?file_id=f1']}><CommentsPage /></MemoryRouter>);
      await new Promise((r) => setTimeout(r, 0));
    });
    const ta = container.querySelector('textarea')!;
    expect(document.activeElement).not.toBe(ta);
    await act(async () => { (container!.querySelector('button[title="Reply"]') as HTMLButtonElement).click(); });
    expect(document.activeElement).toBe(ta);
  });

  it('a failed load shows the error with Try again, not "no messages yet", and Try again refetches', async () => {
    apiMock.mockImplementation(() => Promise.resolve({ ok: true, files: [] }));
    const list = vi.mocked(commentsApi.listComments);
    list.mockRejectedValueOnce(new Error('offline'));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(<MemoryRouter initialEntries={['/comments?file_id=f1']}><CommentsPage /></MemoryRouter>);
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(container.querySelector('[data-testid="error-state"]')).not.toBeNull();
    expect(container.textContent).toContain("Couldn't load comments");
    expect(container.textContent).not.toContain('No messages yet');

    const calls = list.mock.calls.length;
    const retry = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'))!;
    await act(async () => { retry.click(); await new Promise((r) => setTimeout(r, 0)); });
    expect(list.mock.calls.length).toBe(calls + 1);
    expect(container.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(container.querySelector('#comment-c1')).not.toBeNull();
  });

  async function renderAs(userId: string) {
    apiMock.mockImplementation((path: string) => Promise.resolve(
      path.startsWith('/api/me/blocks')
        ? { ok: true }
        : path.startsWith('/api/me')
          ? { user: { id: userId, name: 'Me', email: 'm@x.dev', avatar_url: null } }
          : path.startsWith('/api/files')
            ? { ok: true, files: [] }
            : { ok: true },
    ));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(<MemoryRouter initialEntries={['/comments?file_id=f1']}><CommentsPage /></MemoryRouter>);
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  it('offers Report and Block on someone else\'s message, and blocks only after "Are you sure?"', async () => {
    await renderAs('u1');
    expect(container!.querySelector('button[aria-label="Report"]')).not.toBeNull();
    const block = container!.querySelector<HTMLButtonElement>('button[aria-label="Block Bob"]')!;
    expect(block).not.toBeNull();
    await act(async () => { block.click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const dialog = document.querySelector<HTMLElement>('[data-testid="block-dialog"]')!;
    expect(dialog.textContent).toContain('Are you sure?');
    expect(apiMock).not.toHaveBeenCalledWith('/api/me/blocks', expect.anything());
    vi.mocked(commentsApi.listComments).mockClear();
    await act(async () => { dialog.querySelector<HTMLElement>('[data-testid="block-confirm"]')!.click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(apiMock).toHaveBeenCalledWith('/api/me/blocks', { method: 'POST', body: JSON.stringify({ user_id: 'u2' }) });
    // The thread is refetched; the server leaves the blocked person's comments out.
    expect(commentsApi.listComments).toHaveBeenCalled();
  });

  // An account can have an empty name. Its address stands in where the reader
  // may see addresses; a role without the team list gets null for it.
  it.each([
    ['their address, for a reader who may see it', 'bob@example.test', 'bob@example.test', 'B', 'Block bob@example.test'],
    ['"Unknown", for a reader who may not', null, 'Unknown', '?', 'Block this person'],
  ])('names an author without a name by %s', async (_what, email, name, letter, label) => {
    vi.mocked(commentsApi.listComments).mockResolvedValueOnce([{ ...comment, user_name: '', user_email: email }]);
    await renderAs('u1');
    const row = container!.querySelector('#comment-c1')!;
    expect(row.querySelector('p > bdi')!.textContent).toBe(name);
    expect(row.querySelector('.size-8')!.textContent).toBe(letter);
    const block = row.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    expect(block.title).toBe(label);
    await act(async () => { block.click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(document.querySelector('[data-testid="block-dialog"]')!.textContent)
      .toContain(email ? `You are blocking ${email}.` : 'You are blocking this person.');
    expect(document.body.textContent).not.toMatch(/null|undefined/);
  });

  it('offers neither on your own message', async () => {
    await renderAs('u2');
    expect(container!.querySelector('button[aria-label="Report"]')).toBeNull();
    expect(container!.querySelector('button[aria-label^="Block"]')).toBeNull();
  });
});
