import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientEvent } from '@/lib/support-chat/client';
import type { ServerFrame } from '@/lib/support-chat/types';

vi.mock('@/api/support-chat', () => ({
  fetchChatSummary: vi.fn(),
  fetchChatMessages: vi.fn(async () => []),
  postChatMessage: vi.fn(),
  postChatSeen: vi.fn(async () => undefined),
  uploadChatImages: vi.fn(),
  chatSocketUrl: () => 'wss://x/socket',
  fetchConversations: vi.fn(async () => []),
  fetchConversationMessages: vi.fn(async () => []),
  endConversation: vi.fn(),
  startConversation: vi.fn(),
  postRating: vi.fn(),
}));

const person = (id: string) => ({ id, name: id, email: `${id}@example.com`, avatar_url: null, deletion_scheduled_for: null });
const conversation = (id: string) => ({ id, status: 'answered', persona: null, ended_by: null, ended_at: null, rating: null, started_at: 1 });

/**
 * The page as it really starts: the boot gate reads who is signed in before the chat is loaded or
 * mounted, so no change ever announces that person to the chat.
 */
async function openPageAs(id: string) {
  vi.resetModules();
  const { useSession } = await import('./session');
  useSession.setState({ user: person(id) });
  const rest = await import('@/api/support-chat');
  const { useSupportChat, __setClientFactory } = await import('./support-chat');
  const page = {
    rest,
    chat: () => useSupportChat.getState(),
    closes: 0,
    emit: (_e: ClientEvent): void => { throw new Error('not connected'); },
    frame: (f: unknown) => page.emit({ type: 'frame', frame: f as ServerFrame }),
    /** GET /api/me answered: with another person (signed in from another tab) or with a 401. */
    meAnswers: (who: string | null) => useSession.setState({ user: who ? person(who) : null }),
  };
  __setClientFactory((onEvent) => {
    page.emit = onEvent;
    return { connect() {}, close() { page.closes++; }, send() {}, sendMessage: (_b, _i, mid = '') => mid, discard() {} };
  });
  return page;
}

const ready = (body: string) => ({
  v: 1, type: 'ready', chat_id: 'chat1', conversation: conversation('c1'), staff_online: true, persona_online: false, unread: 0,
  messages: [{ id: 'm1', chat_id: 'c1', author_type: 'user', author_id: 'first', author_name: 'first', kind: 'text', persona_id: null, body, meta: null, attachments: [], created_at: 5, persona: null }],
});

beforeEach(() => localStorage.clear());

describe('the chat of a person who was signed in before it was loaded', () => {
  it.each([['is signed out', null], ['is replaced by another person', 'second']])('is gone when that person %s', async (_name, next) => {
    const page = await openPageAs('first');
    page.chat().openPanel();
    page.emit({ type: 'state', state: 'online' });
    page.frame(ready('my private question'));
    await page.chat().send('on its way', []);
    expect(page.chat().messages.map((m) => m.body)).toEqual(['my private question', 'on its way']);
    page.meAnswers(next);
    expect(page.chat()).toMatchObject({ messages: [], conversation: null, lastFailedDraft: null, pending: {}, panel: 'closed' });
    expect(page.closes).toBe(1);
  });

  it('stays when the same person is read again', async () => {
    const page = await openPageAs('first');
    page.chat().openPanel();
    page.frame(ready('my question'));
    page.meAnswers('first');
    expect(page.chat()).toMatchObject({ panel: 'open', messages: [{ id: 'm1' }] });
    expect(page.closes).toBe(0);
  });
});

/** A request the test answers itself, after the person has left. */
function held<T>() {
  let answer!: (v: T) => void;
  let fail!: (e: unknown) => void;
  const promise = new Promise<T>((r, x) => { answer = r; fail = x; });
  return { promise, answer, fail };
}

describe('an answer to a question the last person asked', () => {
  const untouched = { conversation: null, persona: null, unread: 0, notAvailable: false, lastError: null, history: [], historyLoaded: false, historyError: null, historyMessages: [], lastFailedDraft: null, messages: [] };

  it('the state of their chat stays out of the next one', async () => {
    const page = await openPageAs('first');
    const summary = held<Awaited<ReturnType<typeof page.rest.fetchChatSummary>>>();
    vi.mocked(page.rest.fetchChatSummary).mockReturnValue(summary.promise);
    const done = page.chat().refreshSummary();
    page.meAnswers('second');
    summary.answer({ available: false, chat: null, conversation: conversation('c1') as never, persona_online: false, staff_online: true, unread: 3 });
    await done;
    expect(page.chat()).toMatchObject(untouched);
  });

  it.each(['comes', 'fails'])('their list of conversations stays out when it %s', async (how) => {
    const page = await openPageAs('first');
    const list = held<Awaited<ReturnType<typeof page.rest.fetchConversations>>>();
    vi.mocked(page.rest.fetchConversations).mockReturnValue(list.promise);
    const done = page.chat().loadHistory();
    page.meAnswers('second');
    if (how === 'comes') list.answer([{ id: 'c0' }] as never);
    else list.fail(new Error('offline'));
    await done;
    expect(page.chat()).toMatchObject(untouched);
  });

  it('their refused rating and their plan are not said to the next one', async () => {
    const page = await openPageAs('first');
    const { ApiError } = await import('@/api/client');
    const rating = held<never>();
    const upload = held<never>();
    const summary = held<never>();
    vi.mocked(page.rest.postRating).mockReturnValue(rating.promise);
    vi.mocked(page.rest.uploadChatImages).mockReturnValue(upload.promise);
    vi.mocked(page.rest.fetchChatSummary).mockReturnValue(summary.promise);
    page.chat().openPanel();
    page.frame(ready('my private question'));
    await page.chat().viewConversation('c0');
    const done = [page.chat().rate(5, true, ''), page.chat().send('look', [new File(['x'], 'a.png', { type: 'image/png' })]), page.chat().refreshSummary()];
    page.meAnswers('second');
    rating.fail(new ApiError(409, JSON.stringify({ ok: false, error: 'rating_closed' })));
    upload.fail(new ApiError(404, ''));
    summary.fail(new ApiError(404, ''));
    await Promise.all(done);
    expect(page.chat()).toMatchObject(untouched);
  });
});
