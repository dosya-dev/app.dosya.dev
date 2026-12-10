import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { LinkActivityPanel } = await import('./link-activity-panel');
const { useWorkspace } = await import('@/stores/workspace');
type AlbumLink = import('@/lib/album-api').AlbumLink;
type LinkComment = import('@/lib/album-api').LinkComment;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const LINK: AlbumLink = {
  id: 'sh_1', token: null, url: null, created_by: 'u_me', created_at: 1_765_000_000,
  live: true, revoked: false, expires_at: null, password_protected: false, max_downloads: null,
  lock_mode: 'none', strip_metadata: true, title: 'Summer', message: null,
  comments_on: true, reactions_on: true, show_places: false, notify_owner: true,
  counts: { views: 4, downloads: 0, comments: 3, hearts: 1 },
  can: { edit: true, revoke: true, moderate: true, see_token: false },
};
const READ_ONLY = { edit: false, revoke: false, moderate: false, see_token: false };

// The server's time order: oldest first.
const COMMENTS: LinkComment[] = [
  { id: 'c1', file_id: 'f1', body: '<b>bold?</b>', created_at: 1_765_000_100,
    author: { kind: 'visitor', visitor_id: 'v1', name: 'Anna', email: 'anna@example.com', blocked: false, dosya_user: false } },
  { id: 'c2', file_id: null, body: 'Lovely', created_at: 1_765_000_200,
    author: { kind: 'visitor', visitor_id: 'v2', name: 'Ben', email: null, blocked: true, blocked_via: 'link', dosya_user: true } },
  { id: 'c3', file_id: 'f1', body: 'Thanks!', created_at: 1_765_000_300,
    author: { kind: 'member', user_id: 'u_me', name: 'Me Myself' } },
];

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let comments: LinkComment[];

beforeEach(() => {
  useWorkspace.setState({ activeId: 'ws_1' });
  comments = COMMENTS;
  apiMock.mockReset();
  apiMock.mockImplementation((p: string) => {
    // The server pages newest first.
    if (p.startsWith('/api/albums/alb_1/links/sh_1/comments?')) return Promise.resolve({ ok: true, comments: [...comments].reverse(), older_cursor: null });
    return Promise.resolve({ ok: true });
  });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
});

const flush = async () => {
  for (let i = 0; i < 4; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  }
};

async function mount(canModerate: boolean, link: AlbumLink = LINK) {
  if (!canModerate) link = { ...link, can: READ_ONLY };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
  await act(async () => {
    root!.render(
      <QueryClientProvider client={qc}>
        <LinkActivityPanel open onOpenChange={() => {}} albumId="alb_1" links={[link]} />
      </QueryClientProvider>,
    );
  });
  await flush();
}

const q = <T extends HTMLElement = HTMLElement>(sel: string) => document.body.querySelector<T>(sel);
const qa = (sel: string) => [...document.body.querySelectorAll<HTMLElement>(sel)];
const click = async (el: Element | null) => {
  expect(el).not.toBeNull();
  await act(async () => { (el as HTMLElement).click(); });
  await flush();
};
const calls = (path: string | RegExp, method?: string) => apiMock.mock.calls.filter((c) => {
  const p = c[0] as string;
  return (typeof path === 'string' ? p === path : path.test(p)) && (method === undefined || (c[1] as RequestInit | undefined)?.method === method);
});
const bodyOf = (c: unknown[]) => JSON.parse((c[1] as RequestInit).body as string);

describe('LinkActivityPanel', () => {
  it('lists every comment oldest first (chat order) with the author marks', async () => {
    await mount(true);
    expect(calls(/\/comments\?/)[0][0]).toBe('/api/albums/alb_1/links/sh_1/comments?workspace_id=ws_1&file_id=any');
    expect(qa('[data-testid^="comment-c"]').map((e) => e.dataset.testid)).toEqual(['comment-c1', 'comment-c2', 'comment-c3']);
    expect(q('[data-testid="comment-c3"] [data-mark="owner"]')!.textContent).toBe('Album owner');
    expect(q('[data-testid="comment-c2"] [data-mark="user"]')!.textContent).toBe('dosya user');
    expect(q('[data-testid="comment-c2"] [data-mark="blocked"]')!.textContent).toBe('Blocked');
    expect(q('[data-testid="comment-c1"] [data-mark]')).toBeNull();
    expect(document.body.textContent).toContain('4 views · 3 comments · 1 heart');
  });

  it('renders comment text as text, never as HTML', async () => {
    await mount(true);
    const body = q('[data-testid="comment-c1"] [data-testid="comment-body"]')!;
    expect(body.textContent).toBe('<b>bold?</b>');
    expect(body.querySelector('b')).toBeNull();
  });

  it('shows a visitor email the server sent; without can.moderate there is no reply, delete or block', async () => {
    await mount(true);
    expect(q('[data-testid="comment-c1"] [data-testid="comment-email"]')!.textContent).toBe('anna@example.com');
    act(() => root!.unmount());
    root = null;
    container?.remove();
    // An editor without create_share_links: the server still sends emails, but can.moderate is false.
    await mount(false);
    expect(q('[data-testid="comment-c1"] [data-testid="comment-email"]')!.textContent).toBe('anna@example.com');
    expect(q('[data-action="reply"]')).toBeNull();
    expect(q('[data-action="delete-comment"]')).toBeNull();
    expect(q('[data-action="block"]')).toBeNull();
  });

  it('replies under a comment on that comment\'s photo', async () => {
    await mount(true);
    await click(q('[data-testid="comment-c1"] [data-action="reply"]'));
    const input = q<HTMLTextAreaElement>('[data-testid="reply-input"]')!;
    expect(input.placeholder).toBe('Write a reply');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, ' Thank you ');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(q('[data-action="send-reply"]'));
    const post = calls('/api/albums/alb_1/links/sh_1/comments', 'POST');
    expect(post).toHaveLength(1);
    expect(bodyOf(post[0])).toEqual({ workspace_id: 'ws_1', file_id: 'f1', body: 'Thank you' });
    // The thread is read again after the write.
    expect(calls(/\/comments\?/).length).toBeGreaterThan(1);
  });

  it('asks Are you sure? before deleting a comment', async () => {
    await mount(true);
    await click(q('[data-testid="comment-c2"] [data-action="delete-comment"]'));
    expect(calls(/\/comments\/c2/)).toHaveLength(0);
    expect(q('[data-testid="delete-comment-dialog"]')!.textContent).toContain('Are you sure?');
    expect(q('[data-testid="delete-comment-dialog"]')!.textContent).toContain('You are deleting this comment. Nobody will see it again.');
    await click(q('[data-action="confirm-delete-comment"]'));
    expect(calls('/api/albums/alb_1/links/sh_1/comments/c2?workspace_id=ws_1', 'DELETE')).toHaveLength(1);
  });

  it('blocks and unblocks visitors, and never offers it for a member reply', async () => {
    await mount(true);
    expect(q('[data-testid="comment-c3"] [data-action="block"], [data-testid="comment-c3"] [data-action="unblock"]')).toBeNull();
    await click(q('[data-testid="comment-c1"] [data-action="block"]'));
    expect(calls('/api/albums/alb_1/links/sh_1/visitors/v1/block', 'POST')).toHaveLength(1);
    const unblock = q('[data-testid="comment-c2"] [data-action="unblock"]')!;
    expect(unblock.textContent).toBe('Unblock visitor');
    await click(unblock);
    expect(calls('/api/albums/alb_1/links/sh_1/visitors/v2/block?workspace_id=ws_1', 'DELETE')).toHaveLength(1);
    expect(document.body.textContent).toContain("Their comments are hidden from everyone else. They aren't told.");
  });

  it('keeps a revoked link readable without writes', async () => {
    await mount(true, { ...LINK, revoked: true, live: false, can: { ...READ_ONLY, see_token: true } });
    expect(qa('[data-testid^="comment-c"]')).toHaveLength(3);
    expect(q('[data-action="reply"]')).toBeNull();
    expect(q('[data-action="delete-comment"]')).toBeNull();
  });

  it('hides Unblock for a visitor blocked only through the album owner\'s account block', async () => {
    comments = [
      ...COMMENTS,
      { id: 'c4', file_id: null, body: 'Hi', created_at: 1_765_000_400,
        author: { kind: 'visitor', visitor_id: 'v4', name: 'Pest', email: null, blocked: true, blocked_via: 'account', dosya_user: true } },
    ];
    await mount(true);
    expect(q('[data-testid="comment-c4"] [data-mark="blocked"]')).not.toBeNull();
    expect(q('[data-testid="comment-c4"] [data-action="unblock"]')).toBeNull();
    expect(q('[data-testid="comment-c4"] [data-action="delete-comment"]')).not.toBeNull();
    expect(q('[data-testid="comment-c2"] [data-action="unblock"]')).not.toBeNull();
  });

  it('loads older comments with the before cursor and keeps the window oldest first', async () => {
    apiMock.mockImplementation((p: string) => {
      if (p.includes('/comments?') && p.includes('before=')) return Promise.resolve({ ok: true, comments: [COMMENTS[0]], older_cursor: null });
      if (p.includes('/comments?')) return Promise.resolve({ ok: true, comments: [COMMENTS[2], COMMENTS[1]], older_cursor: '1765000200:c2' });
      return Promise.resolve({ ok: true });
    });
    await mount(true);
    expect(qa('[data-testid^="comment-c"]').map((e) => e.dataset.testid)).toEqual(['comment-c2', 'comment-c3']);
    await click(q('[data-action="load-older"]'));
    expect(calls(/\/comments\?/)[1][0]).toBe('/api/albums/alb_1/links/sh_1/comments?workspace_id=ws_1&file_id=any&before=1765000200%3Ac2');
    expect(qa('[data-testid^="comment-c"]').map((e) => e.dataset.testid)).toEqual(['comment-c1', 'comment-c2', 'comment-c3']);
    expect(q('[data-action="load-older"]')).toBeNull();
  });

  it('says when there are no comments yet', async () => {
    comments = [];
    await mount(true);
    expect(q('[data-testid="no-comments"]')!.textContent).toContain('No comments yet');
  });

  it('a failed load shows the error with Try again, not "No comments yet", and Try again refetches', async () => {
    let fail = true;
    apiMock.mockImplementation((p: string) => {
      if (p.startsWith('/api/albums/alb_1/links/sh_1/comments?')) {
        return fail ? Promise.reject(new Error('offline')) : Promise.resolve({ ok: true, comments: [...comments].reverse(), older_cursor: null });
      }
      return Promise.resolve({ ok: true });
    });
    await mount(true);
    expect(q('[data-testid="error-state"]')!.textContent).toContain("Couldn't load comments");
    expect(q('[data-testid="no-comments"]')).toBeNull();

    fail = false;
    await click(qa('button').find((b) => b.textContent?.includes('Try again')) ?? null);
    expect(calls(/\/comments\?/)).toHaveLength(2);
    expect(q('[data-testid="error-state"]')).toBeNull();
    expect(qa('[data-testid^="comment-c"]')).toHaveLength(3);
  });
});
