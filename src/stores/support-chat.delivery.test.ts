import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/api/support-chat', () => ({
  fetchChatSummary: vi.fn(),
  fetchChatMessages: vi.fn(async () => []),
  postChatMessage: vi.fn(),
  postChatSeen: vi.fn(async () => undefined),
  uploadChatImages: vi.fn(async (files: File[]) => files.map((f, i) => ({ id: `att${i}`, file_name: f.name, content_type: f.type, size_bytes: 1 }))),
  chatSocketUrl: () => 'wss://x/socket',
  fetchConversations: vi.fn(async () => []),
  fetchConversationMessages: vi.fn(async () => []),
  endConversation: vi.fn(),
  startConversation: vi.fn(),
  postRating: vi.fn(),
}));
vi.mock('@/lib/support-chat/sounds', () => ({ playSend: vi.fn(), playReceive: vi.fn(), isMuted: vi.fn(() => false), setMuted: vi.fn() }));
vi.mock('@/lib/support-chat/attention', () => ({ setAttention: vi.fn(), clearAttention: vi.fn() }));

import * as rest from '@/api/support-chat';
import { __setClientFactory, useSupportChat } from './support-chat';
import type { ClientEvent, ConnState } from '@/lib/support-chat/client';
import type { ClientFrame, Conversation, LiveMessage, ServerFrame } from '@/lib/support-chat/types';

// What becomes of a message between Send and the server's word on it, and of a draft in between.

class FakeClient {
  sent: ClientFrame[] = []; discarded: string[] = [];
  messages: { id: string; body: string; ids?: string[] }[] = [];
  constructor(public onEvent: (e: ClientEvent) => void) {}
  connect() { this.state('connecting'); }
  close() {}
  send(f: ClientFrame) { this.sent.push(f); }
  sendMessage(body: string, ids?: string[], id = 'msg_fixed') { this.messages.push({ id, body, ids }); return id; }
  discard(id: string) { this.discarded.push(id); }
  frame(frame: ServerFrame, status?: number) { this.onEvent(status === undefined ? { type: 'frame', frame } : { type: 'frame', frame, status }); }
  state(state: ConnState) { this.onEvent({ type: 'state', state }); }
}

let fake: FakeClient;
const chat = () => useSupportChat.getState();
const conv = (id: string, over: Partial<Conversation> = {}): Conversation => ({ id, status: 'answered', persona: null, ended_by: null, ended_at: null, rating: null, started_at: 1, ...over });
const ended = conv('c1', { status: 'ended', ended_at: 5 });
const stored = (id: string, body: string, over: Partial<LiveMessage> = {}): LiveMessage => ({
  id, chat_id: 'c1', author_type: 'user', author_id: 'u1', author_name: 'Una', kind: 'text',
  persona_id: null, body, meta: null, attachments: [], created_at: 10, persona: null, ...over,
});
const ready = (over: Partial<Extract<ServerFrame, { type: 'ready' }>> = {}): ServerFrame => ({
  v: 1, type: 'ready', chat_id: 'c1', staff_online: true, persona_online: false, conversation: conv('c1'), messages: [], unread: 0, ...over,
});
const png = (name: string) => new File(['x'], name, { type: 'image/png' });
const bodies = () => chat().messages.map((m) => m.body);
const starts = () => fake.sent.filter((f) => f.type === 'start').length;
const flush = () => vi.advanceTimersByTimeAsync(0);
const ids = (list: { id: string }[]) => list.map((m) => m.id);

/** The panel open on a live connection, the room's list just read. */
function open(over: Parameters<typeof ready>[0] = {}) {
  chat().openPanel();
  fake.state('online');
  fake.frame(ready(over));
}
/** What the composer does on Send: the box goes out as it is. */
async function sendBox() {
  const { box, send } = chat();
  const done = send(box.body.trim(), box.files);
  chat().setBox({ body: '', files: [] });
  await done;
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  vi.clearAllMocks();
  __setClientFactory((onEvent) => { fake = new FakeClient(onEvent); return fake as never; });
  chat().__reset();
});
afterEach(() => { vi.useRealTimers(); __setClientFactory(null); });

describe('the box', () => {
  it('keeps what is typed and attached wherever the chat goes, until the person signs out', async () => {
    const files = [png('a.png')];
    open();
    chat().setBox({ body: 'half a question' });
    chat().setBox({ files });
    chat().minimizePanel();
    chat().openPanel();
    chat().closePanel();
    open();
    await chat().viewConversation('c0');
    await chat().viewConversation(null);
    fake.frame({ v: 1, type: 'conversation', conversation: ended });
    fake.frame({ v: 1, type: 'conversation', conversation: conv('c2') });
    expect(chat().box).toEqual({ body: 'half a question', files });
    chat().__reset();
    expect(chat().box).toEqual({ body: '', files: [] });
  });

  it('takes a message that came back in front of what was typed since', async () => {
    const [a, b] = [png('a.png'), png('b.png')];
    open();
    await chat().send('first', [a]);
    chat().setBox({ body: 'second', files: [b] });
    vi.advanceTimersByTime(15_000);
    expect(chat().takeFailedDraft()).toMatchObject({ body: 'first', files: [a], why: 'offline' });
    expect(chat().box).toMatchObject({ body: 'first\nsecond', files: [a, b] });
    expect(chat().takeFailedDraft()).toBeNull();
    expect(chat().box.body).toBe('first\nsecond');
  });
});

describe('the first message after a conversation ended', () => {
  it('goes out on the next connection when the one that carried its start is gone', async () => {
    open({ conversation: ended });
    await chat().send('new question', []);
    expect(starts()).toBe(1);
    fake.state('reconnecting');
    fake.state('online');
    fake.frame(ready({ conversation: ended }));
    expect(starts()).toBe(2);
    expect(chat()).toMatchObject({ queued: { body: 'new question' }, lastFailedDraft: null });
    fake.frame({ v: 1, type: 'conversation', conversation: conv('c2') });
    // Asked twice, the room answers twice: the message goes out once.
    fake.frame({ v: 1, type: 'conversation', conversation: conv('c2') });
    expect(fake.messages.map((m) => m.body)).toEqual(['new question']);
    expect(chat().queued).toBeNull();
  });

  it('goes out when its start had arrived and only the answer was lost', async () => {
    open({ conversation: ended });
    await chat().send('new question', []);
    fake.state('reconnecting');
    fake.state('online');
    fake.frame(ready({ conversation: conv('c2') }));
    expect(fake.messages.map((m) => m.body)).toEqual(['new question']);
    expect(starts()).toBe(1);
  });

  it('comes back with its pictures after the usual wait when nothing answers', async () => {
    const files = [png('a.png')];
    open({ conversation: ended });
    await chat().send('new question', files);
    vi.advanceTimersByTime(14_999);
    expect(chat().lastFailedDraft).toBeNull();
    vi.advanceTimersByTime(1);
    expect(chat()).toMatchObject({ queued: null, lastFailedDraft: { body: 'new question', files, why: 'offline' } });
    // The answer after all: an open conversation, and nothing goes out behind the person's back.
    fake.frame({ v: 1, type: 'conversation', conversation: conv('c2') });
    expect(fake.messages).toEqual([]);
  });

  it('is waited for on its own: neither the end of an earlier wait nor its own start cuts it short', async () => {
    open({ conversation: ended });
    await chat().send('one', []);
    vi.advanceTimersByTime(5_000);
    fake.frame({ v: 1, type: 'error', code: 'too_many_conversations', message: 'x' });
    expect(chat().takeFailedDraft()).toMatchObject({ body: 'one', why: null });
    vi.advanceTimersByTime(5_000);
    await chat().send('two', []);
    vi.advanceTimersByTime(14_000); // 24 s after the first
    expect(chat()).toMatchObject({ queued: { body: 'two' }, lastFailedDraft: null });
    fake.frame({ v: 1, type: 'conversation', conversation: conv('c2') });
    vi.advanceTimersByTime(14_000); // the message itself has its own 15 s from here
    expect(chat().lastFailedDraft).toBeNull();
    vi.advanceTimersByTime(1_000);
    expect(chat().lastFailedDraft).toMatchObject({ body: 'two', why: 'offline' });
  });
});

describe('closing the panel', () => {
  it('leaves a message that had left before the line broke to the next list, which has it', async () => {
    open();
    await chat().send('stored', []);
    const { id } = fake.messages[0];
    fake.state('reconnecting');
    chat().closePanel();
    expect(chat()).toMatchObject({ lastFailedDraft: null, messages: [{ id }] });
    open({ messages: [stored(id, 'stored')] });
    expect(chat()).toMatchObject({ lastFailedDraft: null, messages: [{ id, chat_id: 'c1' }] });
    expect(bodies()).toEqual(['stored']);
  });

  it('gives a message back that the next list does not have', async () => {
    const files = [png('a.png')];
    open();
    await chat().send('lost', files);
    fake.state('reconnecting');
    chat().closePanel();
    open();
    expect(chat()).toMatchObject({ messages: [], lastFailedDraft: { body: 'lost', files, why: 'other' } });
  });

  it('counts a message as left once the connection it waited for is there', async () => {
    chat().openPanel();
    await chat().send('early', []);
    fake.state('online');
    fake.frame(ready());
    fake.state('reconnecting');
    chat().closePanel();
    expect(chat().lastFailedDraft).toBeNull();
    expect(bodies()).toEqual(['early']);
  });

  it.each(['connecting', 'reconnecting', 'closed'] as const)('gives back what waited for a connection that never came: %s', async (state) => {
    chat().openPanel();
    fake.state(state);
    await chat().send('waiting', []);
    chat().closePanel();
    expect(chat()).toMatchObject({ messages: [], lastFailedDraft: { body: 'waiting', files: [], why: 'other' } });
  });
});

describe('a message the list already shows', () => {
  it('is not waited for any longer', async () => {
    open();
    await chat().send('stored', []);
    const { id } = fake.messages[0];
    fake.state('reconnecting');
    fake.state('online');
    fake.frame(ready({ messages: [stored(id, 'stored')] }));
    expect(chat().pending[id]).toBe('sent');
    vi.advanceTimersByTime(20_000);
    expect(chat().lastFailedDraft).toBeNull();
    expect(bodies()).toEqual(['stored']);
  });
});

describe('a message that came back without a refusal', () => {
  const comesBack = async (files: File[] = []) => {
    open();
    await chat().send('hello?', files);
    vi.advanceTimersByTime(15_000);
    chat().takeFailedDraft();
    return fake.messages[0].id;
  };

  it('goes out under its own id when it is sent as it is, however often: the room stores it once', async () => {
    const id = await comesBack([png('a.png')]);
    expect(chat().box).toMatchObject({ body: 'hello?', parts: [{ id }] });
    await sendBox();
    expect(fake.messages.map((m) => m.id)).toEqual([id, id]);
    vi.advanceTimersByTime(15_000);
    chat().takeFailedDraft();
    await sendBox();
    expect(fake.messages.map((m) => m.id)).toEqual([id, id, id]);
    fake.frame({ v: 1, type: 'ack', id, message: stored(id, 'hello?') });
    expect(bodies()).toEqual(['hello?']);
  });

  it.each([
    ['its text was changed', () => chat().setBox({ body: 'hello? anybody' })],
    ['its text was changed and written again', () => { chat().setBox({ body: '' }); chat().setBox({ body: 'hello?' }); }],
    ['a picture was added', () => chat().setBox({ files: [png('b.png')] })],
  ])('is a new message when %s', async (_name, change) => {
    const id = await comesBack();
    change();
    await sendBox();
    expect(fake.messages[1].id).not.toBe(id);
  });

  it('is a new message in another conversation', async () => {
    const id = await comesBack();
    fake.frame({ v: 1, type: 'conversation', conversation: conv('c2') });
    expect(chat().box.body).toBe('hello?');
    await sendBox();
    expect(fake.messages[1].id).not.toBe(id);
  });

  it('is a new message when the room refused it', async () => {
    open();
    await chat().send('hello?', []);
    const { id } = fake.messages[0];
    fake.frame({ v: 1, type: 'error', code: 'bad_frame', message: 'an image of this message is not available', id });
    chat().takeFailedDraft();
    await sendBox();
    expect(fake.messages[1].id).not.toBe(id);
  });

  it.each([
    ['an answer', (id: string) => fake.frame({ v: 1, type: 'ack', id, message: stored(id, 'hello?') })],
    ['the room itself', (id: string) => fake.frame({ v: 1, type: 'message', message: stored(id, 'hello?') })],
    ['the next list', (id: string) => fake.frame(ready({ messages: [stored(id, 'hello?')] }))],
  ])('leaves the box when %s shows that it arrived after all', async (_name, turnsUp) => {
    turnsUp(await comesBack());
    expect(bodies()).toEqual(['hello?']);
    expect(chat()).toMatchObject({ box: { body: '', files: [] }, lastFailedDraft: null });
  });

  it('is not put into the box any more when it turns up before the box was on the screen', async () => {
    open();
    await chat().send('hello?', []);
    const { id } = fake.messages[0];
    vi.advanceTimersByTime(15_000);
    fake.frame({ v: 1, type: 'message', message: stored(id, 'hello?') });
    expect(chat().takeFailedDraft()).toBeNull();
    expect(bodies()).toEqual(['hello?']);
  });

  it('stays in the box when it was changed before it turned up', async () => {
    const id = await comesBack();
    chat().setBox({ body: 'hello? one more thing' });
    fake.frame({ v: 1, type: 'message', message: stored(id, 'hello?') });
    expect(chat().box.body).toBe('hello? one more thing');
    expect(bodies()).toEqual(['hello?']);
  });
});

describe('several messages that came back', () => {
  /** Sent two seconds apart on a line that is dead without saying so. Each comes back after its own 15 s, the box on the screen. */
  const comeBack = async (typed: string) => {
    open();
    for (const body of ['hi', 'I have a problem', 'my upload fails']) {
      await chat().send(body, []);
      vi.advanceTimersByTime(2_000);
    }
    if (typed) chat().setBox({ body: typed });
    vi.advanceTimersByTime(9_000);
    for (const at of [15, 17, 19]) {
      expect(chat().takeFailedDraft(), `after ${at} s`).toMatchObject({ why: 'offline' });
      vi.advanceTimersByTime(2_000);
    }
    return fake.messages.map((m) => m.id);
  };

  it('stand in the box as they were written, in front of what was typed since', async () => {
    await comeBack('anybody?');
    expect(chat().box.body).toBe('hi\nI have a problem\nmy upload fails\nanybody?');
  });

  it('go out together as one new message', async () => {
    const ids = await comeBack('');
    await sendBox();
    expect(fake.messages[3].body).toBe('hi\nI have a problem\nmy upload fails');
    expect(ids).not.toContain(fake.messages[3].id);
  });

  it('lose the one that arrived after all; the others and what was typed stay, and the last one left keeps its id', async () => {
    const [first, second, third] = await comeBack('anybody?');
    fake.frame(ready({ messages: [stored(second, 'I have a problem')] }));
    expect(chat().box.body).toBe('hi\nmy upload fails\nanybody?');
    fake.frame({ v: 1, type: 'message', message: stored(first, 'hi') });
    fake.frame({ v: 1, type: 'message', message: stored(third, 'my upload fails') });
    expect(chat().box).toMatchObject({ body: 'anybody?', files: [] });
    await sendBox();
    expect(ids(fake.messages).slice(3)).toEqual([expect.not.stringMatching(new RegExp([first, second, third].join('|')))]);
  });

  it('are left alone once something was changed: nothing disappears under the hands', async () => {
    const [first] = await comeBack('');
    chat().setBox({ body: `${chat().box.body}!` });
    fake.frame(ready({ messages: [stored(first, 'hi')] }));
    expect(chat().box.body).toBe('hi\nI have a problem\nmy upload fails!');
  });

  it('wait in the same order when no box is there to take them', async () => {
    open();
    for (const body of ['one', 'two', 'three']) await chat().send(body, []);
    const [, two] = ids(fake.messages);
    vi.advanceTimersByTime(15_000);
    fake.frame({ v: 1, type: 'message', message: stored(two, 'two') });
    expect(chat().lastFailedDraft).toMatchObject({ body: 'one\nthree', why: 'offline' });
  });
});

describe('a message from before the last close, when another conversation is active at the next opening', () => {
  const files = [png('a.png')];
  /** Sent on a line that was dead without saying so, then closed; meanwhile support opened c2. */
  const reopen = async () => {
    open();
    await chat().send('did this arrive?', files);
    const { id } = fake.messages[0];
    chat().closePanel();
    open({ conversation: conv('c2'), messages: [stored('m9', 'hello from the new one', { chat_id: 'c2', author_type: 'staff' })] });
    return id;
  };

  it('comes back when its own conversation does not have it', async () => {
    vi.mocked(rest.fetchConversationMessages).mockResolvedValueOnce([stored('m1', 'older')]).mockResolvedValue([]);
    await reopen();
    await flush();
    expect(vi.mocked(rest.fetchConversationMessages).mock.calls[0][0]).toBe('c1');
    expect(chat().lastFailedDraft).toMatchObject({ body: 'did this arrive?', files, why: 'other' });
    expect(bodies()).toEqual(['hello from the new one']);
  });

  it('is left alone when its own conversation has it, even far down the list', async () => {
    const page = Array.from({ length: 50 }, (_, i) => stored(`m${100 + i}`, 'older', { created_at: 100 + i }));
    let id = '';
    vi.mocked(rest.fetchConversationMessages).mockImplementation(async (_c, after?: number) => (
      after === undefined ? page : [...page.slice(-1), stored(id, 'did this arrive?', { created_at: 200 })]
    ));
    const done = reopen().then((i) => { id = i; });
    await done;
    await flush();
    expect(chat().lastFailedDraft).toBeNull();
    expect(bodies()).toEqual(['hello from the new one']);
  });

  it('comes back when nobody can say: better read twice than never', async () => {
    vi.mocked(rest.fetchConversationMessages).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await reopen();
    await flush();
    expect(chat().lastFailedDraft).toMatchObject({ body: 'did this arrive?', files, why: 'other' });
  });

  it('is nobody else\'s when its person signs out before the answer', async () => {
    let answer!: (m: LiveMessage[]) => void;
    vi.mocked(rest.fetchConversationMessages).mockReturnValueOnce(new Promise((r) => { answer = r; }));
    await reopen();
    chat().__reset();
    answer([]);
    await flush();
    expect(chat()).toMatchObject({ lastFailedDraft: null, box: { body: '', files: [] }, messages: [] });
  });
});

describe('where only plain requests work', () => {
  it('the list settles what the last visit left open: there it stays once, missing it comes back', async () => {
    open();
    fake.state('polling');
    await chat().send('arrived', []);
    await chat().send('lost', []);
    const [arrived] = fake.messages.map((m) => m.id);
    chat().closePanel();
    chat().openPanel();
    fake.state('polling');
    expect(bodies()).toEqual(['arrived', 'lost']);
    // Offline: nobody can say yet, so it is asked again after the next list.
    vi.mocked(rest.fetchConversationMessages).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    fake.onEvent({ type: 'polled' });
    await flush();
    expect(chat().lastFailedDraft).toBeNull();
    vi.mocked(rest.fetchConversationMessages).mockResolvedValue([stored(arrived, 'arrived')]);
    // Sent on this visit: its own request answers for it.
    await chat().send('new', []);
    fake.onEvent({ type: 'polled' });
    fake.onEvent({ type: 'polled' });
    await flush();
    expect(vi.mocked(rest.fetchConversationMessages).mock.calls.map(([id]) => id)).toEqual(['c1', 'c1', 'c1']);
    expect(chat()).toMatchObject({ messages: [{ id: arrived, chat_id: 'c1' }, { body: 'new' }], lastFailedDraft: { body: 'lost', why: 'other' } });
  });

  it('asks for the thread it knows nothing about by no name, and for nothing when nothing is open', async () => {
    chat().openPanel();
    fake.state('polling');
    fake.onEvent({ type: 'polled' });
    await flush();
    expect(rest.fetchChatMessages).not.toHaveBeenCalled();
    await chat().send('lost', []);
    chat().closePanel();
    chat().openPanel();
    fake.state('polling');
    fake.onEvent({ type: 'polled' });
    await flush();
    expect(rest.fetchChatMessages).toHaveBeenCalled();
    expect(rest.fetchConversationMessages).not.toHaveBeenCalled();
    expect(chat()).toMatchObject({ messages: [], lastFailedDraft: { body: 'lost' } });
  });
});

describe('an error', () => {
  const two = async () => {
    open();
    await chat().send('older', []);
    await chat().send('newer', []);
    return fake.messages.map((m) => m.id);
  };

  it('that names its message gives back that one, not the newest', async () => {
    const [older] = await two();
    fake.frame({ v: 1, type: 'error', code: 'bad_frame', message: 'x', id: older });
    expect(chat().lastFailedDraft).toMatchObject({ body: 'older', why: 'other' });
    expect(bodies()).toEqual(['newer']);
  });

  it('about a message that is back already touches no other', async () => {
    const [older] = await two();
    fake.frame({ v: 1, type: 'error', code: 'bad_frame', message: 'x', id: older });
    fake.frame({ v: 1, type: 'error', code: 'rate_limited', message: 'x', id: older });
    expect(chat().lastFailedDraft?.body).toBe('older');
    expect(bodies()).toEqual(['newer']);
  });

  it('that names none is taken for the newest, as an older server means it', async () => {
    await two();
    fake.frame({ v: 1, type: 'error', code: 'rate_limited', message: 'x' });
    expect(chat().lastFailedDraft?.body).toBe('newer');
    expect(bodies()).toEqual(['older']);
  });

  it('for one message of an ended conversation leaves the others to their own', async () => {
    vi.mocked(rest.fetchChatSummary).mockResolvedValue({ available: true, chat: null, conversation: ended, persona_online: false, staff_online: true, unread: 0 });
    const [older, newer] = await two();
    fake.frame({ v: 1, type: 'error', code: 'conversation_ended', message: 'x', id: newer });
    fake.frame({ v: 1, type: 'ack', id: older, message: stored(older, 'older') });
    await flush();
    expect(chat()).toMatchObject({ justEnded: true, lastFailedDraft: { body: 'newer', why: 'other' } });
    expect(bodies()).toEqual(['older']);
  });

  it.each([
    ['nothing answered', 0, 'offline'],
    ['the server refused it', 409, 'other'],
    ['the server failed', 500, 'other'],
  ] as const)('of a plain request blames the connection only when that is to blame: %s', async (_name, status, why) => {
    open();
    fake.state('polling');
    await chat().send('x', []);
    fake.frame({ v: 1, type: 'error', code: 'bad_frame', message: 'send_failed', id: fake.messages[0].id }, status);
    expect(chat().lastFailedDraft).toMatchObject({ body: 'x', why });
  });

  it('of the room itself never blames the connection, also right after it was gone', async () => {
    open();
    await chat().send('x', []);
    fake.state('polling');
    fake.frame({ v: 1, type: 'error', code: 'bad_frame', message: 'x', id: fake.messages[0].id });
    expect(chat().lastFailedDraft?.why).toBe('other');
  });

  it('that ends the connection says nothing about the message: the next list clears it up', async () => {
    open();
    await chat().send('sent', []);
    const { id } = fake.messages[0];
    fake.state('closed');
    fake.frame({ v: 1, type: 'error', code: 'bad_frame', message: 'too_many_sockets' });
    chat().takeFailedDraft();
    expect(chat().box).toMatchObject({ body: 'sent', parts: [{ id }] });
    chat().closePanel();
    open({ messages: [stored(id, 'sent')] });
    expect(chat()).toMatchObject({ box: { body: '', files: [] }, lastFailedDraft: null });
    expect(bodies()).toEqual(['sent']);
  });

  it('that the plan has no live chat gives everything back at once, without a reason of its own', async () => {
    open();
    await chat().send('sent', []);
    fake.frame({ v: 1, type: 'error', code: 'not_available', message: 'x' });
    expect(chat()).toMatchObject({ notAvailable: true, messages: [], lastFailedDraft: { body: 'sent', why: null } });
    vi.advanceTimersByTime(20_000);
    expect(chat().lastFailedDraft).toMatchObject({ body: 'sent', why: null });
  });
});

describe('the pictures of own rows', () => {
  const made: string[] = [];
  const freed: string[] = [];
  const before = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  beforeEach(() => {
    made.length = 0;
    freed.length = 0;
    URL.createObjectURL = () => { made.push(`blob:${made.length}`); return made[made.length - 1]; };
    URL.revokeObjectURL = (u) => { freed.push(u); };
  });
  afterEach(() => { URL.createObjectURL = before.create; URL.revokeObjectURL = before.revoke; });

  const sendPicture = async () => {
    open();
    await chat().send('look', [png('a.png')]);
    const { id } = fake.messages[0];
    fake.frame({ v: 1, type: 'ack', id, message: stored(id, 'look') });
    expect(made).toEqual(['blob:0']);
    return id;
  };

  it('stay on the screen when the list repeats the row', async () => {
    const id = await sendPicture();
    fake.frame(ready({ messages: [stored(id, 'look')] }));
    expect(chat().messages[0].previews?.map((p) => p.url)).toEqual(['blob:0']);
    expect(freed).toEqual([]);
  });

  it('are released with the thread of another conversation', async () => {
    await sendPicture();
    fake.frame({ v: 1, type: 'conversation', conversation: conv('c2') });
    expect(freed).toEqual(['blob:0']);
  });

  it('are released when the person signs out', async () => {
    await sendPicture();
    chat().__reset();
    expect(freed).toEqual(['blob:0']);
  });
});
