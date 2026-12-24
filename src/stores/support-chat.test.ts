import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
vi.mock('@/lib/support-chat/sounds', () => ({
  playSend: vi.fn(), playReceive: vi.fn(),
  isMuted: vi.fn(() => false), setMuted: vi.fn(),
}));
vi.mock('@/lib/support-chat/attention', () => ({ setAttention: vi.fn(), clearAttention: vi.fn() }));

import * as rest from '@/api/support-chat';
import { ApiError } from '@/api/client';
import * as sounds from '@/lib/support-chat/sounds';
import * as attention from '@/lib/support-chat/attention';
import { __setClientFactory, useSupportChat } from './support-chat';
import type { ClientEvent, ConnState } from '@/lib/support-chat/client';
import type { ClientFrame, Conversation, LiveMessage, Persona, ServerFrame } from '@/lib/support-chat/types';

class FakeClient {
  connects = 0; closes = 0; sent: ClientFrame[] = []; discarded: string[] = [];
  messages: { id: string; body: string; ids?: string[] }[] = [];
  constructor(public onEvent: (e: ClientEvent) => void) {}
  connect() { this.connects++; }
  close() { this.closes++; }
  send(f: ClientFrame) { this.sent.push(f); }
  sendMessage(body: string, ids?: string[], id = 'msg_fixed') { this.messages.push({ id, body, ids }); return id; }
  discard(id: string) { this.discarded.push(id); }
  frame(frame: ServerFrame, status?: number) { this.onEvent(status === undefined ? { type: 'frame', frame } : { type: 'frame', frame, status }); }
  state(state: ConnState) { this.onEvent({ type: 'state', state }); }
}

let fake: FakeClient;
let created = 0;
const carl: Persona = { id: 'p1', name: 'Carl', title: 'Support', avatar_url: '/api/support/personas/p1/avatar', active: true };
const staffMsg = (id: string, persona: Persona | null = null): LiveMessage => ({
  id, chat_id: 'c1', author_type: 'staff', author_id: 's', author_name: persona?.name ?? 'Sam', kind: 'text',
  persona_id: persona?.id ?? null, body: 'hello', meta: null, attachments: [], created_at: 10, persona,
});
const conv = (id: string, over: Partial<Conversation> = {}): Conversation => ({ id, status: 'answered', persona: null, ended_by: null, ended_at: null, rating: null, started_at: 1, ...over });
const png = (name: string) => new File(['x'], name, { type: 'image/png' });
const ready = (over: Partial<Extract<ServerFrame, { type: 'ready' }>> = {}): ServerFrame => ({
  v: 1, type: 'ready', chat_id: 'c1', staff_online: true, persona_online: false, conversation: conv('c1'), messages: [], unread: 0, ...over,
});

function setVisibility(v: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
}

beforeEach(() => {
  vi.useFakeTimers();
  created = 0;
  localStorage.clear();
  vi.clearAllMocks();
  setVisibility('visible');
  __setClientFactory((onEvent) => { created++; fake = new FakeClient(onEvent); return fake as never; });
  useSupportChat.getState().__reset();
});
afterEach(() => { vi.useRealTimers(); __setClientFactory(null); });

describe('support chat store', () => {
  it('opens no socket on boot', () => {
    expect(created).toBe(0);
    expect(useSupportChat.getState().panel).toBe('closed');
  });

  it('closePanel disconnects; openPanel connects once', () => {
    const s = useSupportChat.getState();
    s.openPanel();
    s.minimizePanel();
    s.openPanel();
    expect(created).toBe(1);
    expect(fake.connects).toBe(1);
    useSupportChat.getState().closePanel();
    expect(fake.closes).toBe(1);
    expect(useSupportChat.getState().conn).toBe('idle');
    expect(localStorage.getItem('dosya.supportChat.panel')).toBe('closed');
    useSupportChat.getState().openPanel();
    expect(created).toBe(2);
  });

  it('a staff message while minimized reopens the panel and bumps unread when hidden', () => {
    useSupportChat.getState().openPanel();
    useSupportChat.getState().minimizePanel();
    setVisibility('hidden');
    fake.frame({ v: 1, type: 'message', message: staffMsg('m1') });
    const st = useSupportChat.getState();
    expect(st.panel).toBe('open');
    expect(st.unread).toBe(1);
    expect(st.messages.map((m) => m.id)).toEqual(['m1']);
  });

  it('sends delivered and seen for staff messages while open and visible, and does not count them unread', () => {
    useSupportChat.getState().openPanel();
    fake.frame({ v: 1, type: 'message', message: staffMsg('m1') });
    expect(fake.sent).toEqual([
      { v: 1, type: 'delivered', message_id: 'm1' },
      { v: 1, type: 'seen', last_message_id: 'm1' },
    ]);
    expect(useSupportChat.getState().unread).toBe(0);
  });

  it('counts unread while minimized-then-reopened is visible only after markSeen resets it', () => {
    useSupportChat.getState().openPanel();
    setVisibility('hidden');
    fake.frame({ v: 1, type: 'message', message: staffMsg('m1') });
    expect(useSupportChat.getState().unread).toBe(1);
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(fake.sent.at(-1)).toEqual({ v: 1, type: 'seen', last_message_id: 'm1' });
    useSupportChat.getState().markSeen();
    expect(useSupportChat.getState().unread).toBe(0);
  });

  it('pending goes sending then sent on ack, with the pending entry present before the frame is sent', async () => {
    useSupportChat.getState().openPanel();
    await useSupportChat.getState().send('hi', []);
    const id = fake.messages[0].id;
    expect(useSupportChat.getState().pending[id]).toBe('sending');
    fake.frame({ v: 1, type: 'ack', id, message: { ...staffMsg(id), author_type: 'user' } });
    expect(useSupportChat.getState().pending[id]).toBe('sent');
    vi.advanceTimersByTime(20_000);
    expect(useSupportChat.getState().lastFailedDraft).toBeNull();
  });

  it('uploads files first, then sends the ids', async () => {
    vi.mocked(rest.uploadChatImages).mockResolvedValue([{ id: 'att1', file_name: 'a.png', content_type: 'image/png', size_bytes: 1 }]);
    useSupportChat.getState().openPanel();
    await useSupportChat.getState().send('pic', [new File(['x'], 'a.png')]);
    expect(fake.messages[0]).toMatchObject({ body: 'pic', ids: ['att1'] });
  });

  it('shows the message with image previews while the upload runs, then sends with the same id', async () => {
    let finish!: (a: Awaited<ReturnType<typeof rest.uploadChatImages>>) => void;
    vi.mocked(rest.uploadChatImages).mockReturnValue(new Promise((r) => { finish = r; }));
    useSupportChat.getState().openPanel();
    const done = useSupportChat.getState().send('pic', [new File(['x'], 'a.png')]);
    const row = useSupportChat.getState().messages.at(-1)!;
    expect(row).toMatchObject({ body: 'pic', author_type: 'user' });
    expect(row.previews).toEqual([{ key: expect.any(String), url: expect.any(String), name: 'a.png' }]);
    expect(useSupportChat.getState().pending[row.id]).toBe('uploading');
    expect(fake.messages).toHaveLength(0);
    // An error frame during the upload belongs to an earlier send, not this one.
    fake.frame({ v: 1, type: 'error', code: 'rate_limited', message: 'slow' });
    expect(useSupportChat.getState().pending[row.id]).toBe('uploading');
    finish([{ id: 'att1', file_name: 'a.png', content_type: 'image/png', size_bytes: 1 }]);
    await done;
    expect(fake.messages[0]).toMatchObject({ id: row.id, body: 'pic', ids: ['att1'] });
    expect(useSupportChat.getState().pending[row.id]).toBe('sending');
    const acked = { ...staffMsg(row.id), author_type: 'user' as const, attachments: [{ id: 'att1', file_name: 'a.png', content_type: 'image/png', size_bytes: 1 }] };
    fake.frame({ v: 1, type: 'ack', id: row.id, message: acked });
    // The local previews stay on the acked row so the image does not reload.
    expect(useSupportChat.getState().messages.find((m) => m.id === row.id)?.previews).toEqual(row.previews);
  });

  it.each([
    ['an image over the limit', new ApiError(413, '{"ok":false,"error":"Each image must be under 5 MB"}'), 'too_large'],
    ['a file that is no image', new ApiError(400, '{"ok":false,"error":"Only PNG, JPEG, WebP, and GIF images are allowed"}'), 'not_image'],
    ['no connection', new TypeError('Failed to fetch'), 'offline'],
    ['anything else', new ApiError(500, 'boom'), 'other'],
  ])('a failed upload removes the row and gives back the text, the images and the reason: %s', async (_name, error, why) => {
    vi.mocked(rest.uploadChatImages).mockRejectedValue(error);
    const files = [png('a.png'), png('b.png')];
    useSupportChat.getState().openPanel();
    await useSupportChat.getState().send('pic', files);
    const st = useSupportChat.getState();
    expect(st.messages).toHaveLength(0);
    expect(st.pending).toEqual({});
    expect(st.lastFailedDraft).toMatchObject({ body: 'pic', files, why });
    expect(fake.messages).toHaveLength(0);
  });

  it('a plan without live chat gives the message back without a reason of its own: the plan line says it', async () => {
    vi.mocked(rest.uploadChatImages).mockRejectedValue(new ApiError(404, '{"ok":false,"error":"Not found"}'));
    const files = [png('a.png')];
    useSupportChat.getState().openPanel();
    await useSupportChat.getState().send('pic', files);
    expect(useSupportChat.getState()).toMatchObject({ notAvailable: true, lastFailedDraft: { body: 'pic', files, why: null } });
  });

  it.each(['finishes', 'fails'])('closing the panel during an upload gives the message back once, however the upload ends: %s', async (end) => {
    let finish!: (a: Awaited<ReturnType<typeof rest.uploadChatImages>>) => void;
    let fail!: (e: unknown) => void;
    vi.mocked(rest.uploadChatImages).mockReturnValue(new Promise((r, x) => { finish = r; fail = x; }));
    const files = [png('a.png')];
    useSupportChat.getState().openPanel();
    const done = useSupportChat.getState().send('pic', files);
    useSupportChat.getState().closePanel();
    const given = { body: 'pic', files, why: 'other' };
    expect(useSupportChat.getState()).toMatchObject({ messages: [], lastFailedDraft: given });
    if (end === 'finishes') finish([{ id: 'att1', file_name: 'a.png', content_type: 'image/png', size_bytes: 1 }]);
    else fail(new TypeError('Failed to fetch'));
    await done;
    expect(fake.messages).toHaveLength(0);
    expect(useSupportChat.getState().lastFailedDraft).toMatchObject(given);
  });

  it('another conversation becoming the active one during an upload gives the message back', async () => {
    let finish!: (a: Awaited<ReturnType<typeof rest.uploadChatImages>>) => void;
    vi.mocked(rest.uploadChatImages).mockReturnValue(new Promise((r) => { finish = r; }));
    const files = [png('a.png')];
    useSupportChat.getState().openPanel();
    fake.frame(ready());
    const done = useSupportChat.getState().send('pic', files);
    fake.frame({ v: 1, type: 'conversation', conversation: conv('c2') });
    finish([{ id: 'att1', file_name: 'a.png', content_type: 'image/png', size_bytes: 1 }]);
    await done;
    expect(fake.messages).toHaveLength(0);
    expect(useSupportChat.getState()).toMatchObject({ messages: [], pending: {}, lastFailedDraft: { body: 'pic', files, why: 'other' } });
  });

  it('signing out during an upload leaves nothing behind for the next person', async () => {
    let fail!: (e: unknown) => void;
    vi.mocked(rest.uploadChatImages).mockReturnValue(new Promise((_, x) => { fail = x; }));
    useSupportChat.getState().openPanel();
    const done = useSupportChat.getState().send('private', [png('a.png')]);
    useSupportChat.getState().__reset();
    fail(new ApiError(401, 'Unauthorized'));
    await done;
    expect(useSupportChat.getState().lastFailedDraft).toBeNull();
  });

  it('closing the panel gives back a message that waits for the connection, not one that has left', async () => {
    useSupportChat.getState().openPanel();
    fake.state('online');
    await useSupportChat.getState().send('has left', []);
    useSupportChat.getState().closePanel();
    expect(useSupportChat.getState().lastFailedDraft).toBeNull();
    useSupportChat.getState().openPanel();
    fake.state('reconnecting');
    await useSupportChat.getState().send('still waiting', []);
    useSupportChat.getState().closePanel();
    expect(useSupportChat.getState().lastFailedDraft).toMatchObject({ body: 'still waiting', files: [], why: 'other' });
    expect(useSupportChat.getState().messages.map((m) => m.body)).toEqual(['has left']);
  });

  it('a message sent just before the panel closed is kept when the room has it and given back when it never arrived', async () => {
    vi.mocked(rest.uploadChatImages).mockResolvedValue([{ id: 'att1', file_name: 'a.png', content_type: 'image/png', size_bytes: 1 }]);
    useSupportChat.getState().openPanel();
    fake.state('online');
    fake.frame(ready());
    const files = [png('a.png')];
    await useSupportChat.getState().send('arrived', []);
    await useSupportChat.getState().send('lost on the way', files);
    const [arrived] = fake.messages.map((m) => m.id);
    useSupportChat.getState().closePanel();
    useSupportChat.getState().openPanel();
    fake.state('online');
    // Sent on the new connection before the room has listed anything: still on its way, not lost.
    await useSupportChat.getState().send('new', []);
    fake.frame(ready({ messages: [{ ...staffMsg(arrived), author_type: 'user', body: 'arrived' }] }));
    expect(useSupportChat.getState().messages.map((m) => m.body)).toEqual(['arrived', 'new']);
    expect(useSupportChat.getState().lastFailedDraft).toMatchObject({ body: 'lost on the way', files, why: 'other' });
  });

  it('an ack timeout returns the text via lastFailedDraft and drops only that pending message', async () => {
    useSupportChat.getState().openPanel();
    await useSupportChat.getState().send('one', []);
    await useSupportChat.getState().send('two', []);
    const [a, b] = Object.keys(useSupportChat.getState().pending);
    fake.frame({ v: 1, type: 'ack', id: a, message: { ...staffMsg(a), author_type: 'user' } });
    vi.advanceTimersByTime(15_000);
    const st = useSupportChat.getState();
    expect(st.lastFailedDraft).toMatchObject({ body: 'two', files: [], why: 'offline', parts: [{ id: b }] });
    expect(st.pending[b]).toBeUndefined();
    expect(st.pending[a]).toBe('sent');
    expect(fake.discarded).toEqual([b]);
  });

  it('an error frame fails the newest sending message; not_available sets notAvailable', async () => {
    useSupportChat.getState().openPanel();
    await useSupportChat.getState().send('x', []);
    fake.frame({ v: 1, type: 'error', code: 'rate_limited', message: 'slow' });
    expect(useSupportChat.getState().lastFailedDraft).toMatchObject({ body: 'x', files: [], why: 'other' });
    fake.frame({ v: 1, type: 'error', code: 'not_available', message: 'plan' });
    expect(useSupportChat.getState().notAvailable).toBe(true);
  });

  it('a message refused after its upload comes back with its images; an accepted one keeps none', async () => {
    vi.mocked(rest.uploadChatImages).mockResolvedValue([{ id: 'att1', file_name: 'a.png', content_type: 'image/png', size_bytes: 1 }]);
    useSupportChat.getState().openPanel();
    const files = [png('a.png')];
    await useSupportChat.getState().send('accepted', files);
    const id = fake.messages[0].id;
    fake.frame({ v: 1, type: 'ack', id, message: { ...staffMsg(id), author_type: 'user' } });
    expect(useSupportChat.getState().messages.find((m) => m.id === id)?.files).toBeUndefined();
    await useSupportChat.getState().send('refused', files);
    fake.frame({ v: 1, type: 'error', code: 'bad_frame', message: 'no' });
    expect(useSupportChat.getState().lastFailedDraft).toMatchObject({ body: 'refused', files, why: 'other' });
    expect(useSupportChat.getState().messages.map((m) => m.id)).toEqual([id]);
  });

  it('a message that fails while the live connection is down says so', async () => {
    useSupportChat.getState().openPanel();
    fake.state('polling');
    await useSupportChat.getState().send('x', []);
    fake.frame({ v: 1, type: 'error', code: 'bad_frame', message: 'send_failed' }, 0);
    expect(useSupportChat.getState().lastFailedDraft).toMatchObject({ body: 'x', files: [], why: 'offline' });
  });

  it('two messages that fail while no box is there to take them both come back, in order', async () => {
    useSupportChat.getState().openPanel();
    vi.mocked(rest.uploadChatImages).mockRejectedValue(new ApiError(413, 'big'));
    const [a, b] = [png('a.png'), png('b.png')];
    await useSupportChat.getState().send('one', [a]);
    await useSupportChat.getState().send('two', [b]);
    expect(useSupportChat.getState().lastFailedDraft).toMatchObject({ body: 'one\ntwo', files: [a, b], why: 'too_large' });
    expect(useSupportChat.getState().takeFailedDraft()).toMatchObject({ body: 'one\ntwo', files: [a, b], why: 'too_large' });
    expect(useSupportChat.getState().takeFailedDraft()).toBeNull();
  });

  it('refreshSummary updates staffOnline, unread and notAvailable; a 404 means not available', async () => {
    vi.mocked(rest.fetchChatSummary).mockResolvedValueOnce({ available: true, chat: null, conversation: null, persona_online: false, staff_online: true, unread: 3 });
    await useSupportChat.getState().refreshSummary();
    expect(useSupportChat.getState()).toMatchObject({ staffOnline: true, unread: 3, notAvailable: false });
    vi.mocked(rest.fetchChatSummary).mockRejectedValueOnce(new ApiError(404, 'nope'));
    await useSupportChat.getState().refreshSummary();
    expect(useSupportChat.getState().notAvailable).toBe(true);
  });

  it('refreshSummary with chat:null (no conversation yet) stays available, zero unread, and connects nothing', async () => {
    useSupportChat.setState({ staffSeenAt: 42, unread: 5 });
    vi.mocked(rest.fetchChatSummary).mockResolvedValueOnce({ available: true, chat: null, conversation: null, persona_online: false, staff_online: false, unread: 0 });
    await useSupportChat.getState().refreshSummary();
    expect(useSupportChat.getState()).toMatchObject({ notAvailable: false, unread: 0, staffSeenAt: 42, messages: [] });
    expect(created).toBe(0);
  });

  it('typing frames from staff set typing; presence sets staffOnline', () => {
    useSupportChat.getState().openPanel();
    fake.frame({ v: 1, type: 'typing', by: 'staff', on: true, persona_name: 'Carl' });
    fake.frame({ v: 1, type: 'presence', staff_online: true, persona_online: true, persona: carl });
    expect(useSupportChat.getState()).toMatchObject({ typing: true, typingName: 'Carl', staffOnline: true, personaOnline: true, persona: carl });
    fake.frame({ v: 1, type: 'typing', by: 'staff', on: false, persona_name: 'Carl' });
    expect(useSupportChat.getState()).toMatchObject({ typing: false, typingName: null });
  });
});

describe('support chat store: conversations, sounds and attention', () => {
  it('a staff message while the tab is hidden chimes and sets attention with count 1 and the persona name', () => {
    useSupportChat.getState().openPanel();
    setVisibility('hidden');
    fake.frame({ v: 1, type: 'message', message: staffMsg('m1', carl) });
    expect(sounds.playReceive).toHaveBeenCalledTimes(1);
    expect(attention.setAttention).toHaveBeenCalledWith({ count: 1, personaName: 'Carl' });
    expect(useSupportChat.getState().unread).toBe(1);
  });

  it('a staff message on a visible open panel chimes but sets no attention; becoming visible clears it', () => {
    useSupportChat.getState().openPanel();
    fake.frame({ v: 1, type: 'message', message: staffMsg('m1') });
    expect(sounds.playReceive).toHaveBeenCalledTimes(1);
    expect(attention.setAttention).not.toHaveBeenCalled();
    setVisibility('hidden');
    fake.frame({ v: 1, type: 'message', message: staffMsg('m2') });
    expect(attention.setAttention).toHaveBeenCalledWith({ count: 1, personaName: null });
    vi.mocked(attention.clearAttention).mockClear();
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(attention.clearAttention).toHaveBeenCalled();
    expect(useSupportChat.getState().unread).toBe(0);
  });

  it('the page route counts as seen: setPageVisible(true) clears attention and unread', () => {
    useSupportChat.getState().minimizePanel();
    useSupportChat.setState({ unread: 2 });
    useSupportChat.getState().setPageVisible(true);
    expect(attention.clearAttention).toHaveBeenCalled();
    expect(useSupportChat.getState().unread).toBe(0);
    setVisibility('hidden');
    fake.frame({ v: 1, type: 'message', message: staffMsg('m1') });
    expect(useSupportChat.getState().unread).toBe(1);
    setVisibility('visible');
    fake.frame({ v: 1, type: 'message', message: staffMsg('m2') });
    expect(useSupportChat.getState().unread).toBe(1);
    useSupportChat.getState().setPageVisible(false);
  });

  it('a system message does not chime', () => {
    useSupportChat.getState().openPanel();
    fake.frame({ v: 1, type: 'message', message: { ...staffMsg('m1'), author_type: 'system', kind: 'persona_joined' } });
    expect(sounds.playReceive).not.toHaveBeenCalled();
  });

  it('muted: no receive chime and no send pop; toggleMute flips and persists', async () => {
    useSupportChat.getState().toggleMute();
    expect(sounds.setMuted).toHaveBeenCalledWith(true);
    expect(useSupportChat.getState().muted).toBe(true);
    useSupportChat.getState().openPanel();
    fake.frame({ v: 1, type: 'message', message: staffMsg('m1') });
    await useSupportChat.getState().send('hi', []);
    expect(sounds.playReceive).not.toHaveBeenCalled();
    expect(sounds.playSend).not.toHaveBeenCalled();
    useSupportChat.getState().toggleMute();
    expect(sounds.setMuted).toHaveBeenLastCalledWith(false);
    expect(useSupportChat.getState().muted).toBe(false);
  });

  it('send plays the send pop', async () => {
    useSupportChat.getState().openPanel();
    await useSupportChat.getState().send('hi', []);
    expect(sounds.playSend).toHaveBeenCalledTimes(1);
  });

  it('ready carries the conversation, its persona and persona_online', () => {
    useSupportChat.getState().openPanel();
    fake.frame(ready({ conversation: conv('c1', { persona: carl }), persona_online: true }));
    expect(useSupportChat.getState()).toMatchObject({ conversation: { id: 'c1' }, persona: carl, personaOnline: true });
  });

  it('endConversation then startConversation: ended keeps the thread, a new conversation resets messages', () => {
    useSupportChat.getState().openPanel();
    fake.frame(ready({ conversation: conv('c1', { persona: carl }), messages: [staffMsg('m1')] }));
    useSupportChat.getState().endConversation();
    expect(fake.sent.at(-1)).toEqual({ v: 1, type: 'end' });
    fake.frame({ v: 1, type: 'conversation', conversation: conv('c1', { persona: carl, status: 'ended', ended_by: 'user', ended_at: 5 }) });
    expect(useSupportChat.getState().conversation?.status).toBe('ended');
    expect(useSupportChat.getState().messages.map((m) => m.id)).toEqual(['m1']);
    expect(useSupportChat.getState().justEnded).toBe(true);
    // Start after an end only clears the screen; the room hears nothing until the first message.
    useSupportChat.getState().startConversation();
    expect(fake.sent.at(-1)).toEqual({ v: 1, type: 'end' });
    expect(useSupportChat.getState().justEnded).toBe(false);
    fake.frame({ v: 1, type: 'conversation', conversation: conv('c2') });
    expect(useSupportChat.getState().conversation?.id).toBe('c2');
    expect(useSupportChat.getState().messages).toEqual([]);
    expect(useSupportChat.getState().persona).toBeNull();
  });

  it('startConversation on an open conversation still sends start', () => {
    useSupportChat.getState().openPanel();
    fake.frame(ready());
    useSupportChat.getState().startConversation();
    expect(fake.sent.at(-1)).toEqual({ v: 1, type: 'start' });
  });

  it('an ended conversation from ready is not "just ended"; one that ends on screen is, until the panel closes', () => {
    useSupportChat.getState().openPanel();
    fake.frame(ready({ conversation: conv('c1', { status: 'ended', ended_at: 5 }) }));
    expect(useSupportChat.getState().justEnded).toBe(false);
    fake.frame(ready({ conversation: conv('c2') }));
    fake.frame({ v: 1, type: 'conversation', conversation: conv('c2', { status: 'ended', ended_at: 6 }) });
    expect(useSupportChat.getState().justEnded).toBe(true);
    useSupportChat.getState().skipRating();
    expect(useSupportChat.getState().ratingSkipped).toBe(true);
    useSupportChat.getState().closePanel();
    expect(useSupportChat.getState()).toMatchObject({ justEnded: false, ratingSkipped: false });
  });

  it('a conversation that ends while minimized is not "just ended"', () => {
    useSupportChat.getState().openPanel();
    fake.frame(ready());
    useSupportChat.getState().minimizePanel();
    fake.frame({ v: 1, type: 'conversation', conversation: conv('c1', { status: 'ended', ended_at: 6 }) });
    expect(useSupportChat.getState().justEnded).toBe(false);
  });

  it('sending after an end starts a conversation first, then sends the message on it', async () => {
    useSupportChat.getState().openPanel();
    fake.frame(ready({ conversation: conv('c1', { status: 'ended', ended_at: 5 }) }));
    await useSupportChat.getState().send('new question', []);
    expect(fake.sent.at(-1)).toEqual({ v: 1, type: 'start' });
    expect(fake.messages).toEqual([]);
    await useSupportChat.getState().send('twice', []);
    expect(fake.sent.filter((f) => f.type === 'start')).toHaveLength(1);
    // Only one message can wait for the conversation; the next one goes back to the box.
    expect(useSupportChat.getState().takeFailedDraft()).toMatchObject({ body: 'twice', files: [], why: 'other' });
    fake.frame({ v: 1, type: 'conversation', conversation: conv('c2', { status: 'waiting' }) });
    expect(useSupportChat.getState().queued).toBeNull();
    expect(fake.messages.map((m) => m.body)).toEqual(['new question']);
  });

  it('a refused start hands the queued message back to the composer', async () => {
    useSupportChat.getState().openPanel();
    fake.frame(ready({ conversation: conv('c1', { status: 'ended', ended_at: 5 }) }));
    const files = [png('a.png')];
    await useSupportChat.getState().send('new question', files);
    fake.frame({ v: 1, type: 'error', code: 'too_many_conversations', message: 'x' });
    // No reason of its own: the screen shows the daily limit.
    expect(useSupportChat.getState()).toMatchObject({ queued: null, lastFailedDraft: { body: 'new question', files, why: null }, lastError: 'too_many_conversations' });
    expect(fake.messages).toEqual([]);
  });

  it('a new conversation that could not be opened gives back the first message that waits for it', async () => {
    useSupportChat.getState().openPanel();
    fake.frame(ready({ conversation: conv('c1', { status: 'ended', ended_at: 5 }) }));
    fake.state('polling');
    const files = [png('a.png')];
    await useSupportChat.getState().send('new question', files);
    fake.frame({ v: 1, type: 'error', code: 'bad_frame', message: 'bad_frame' }, 0);
    expect(useSupportChat.getState()).toMatchObject({ queued: null, lastFailedDraft: { body: 'new question', files, why: 'offline' } });
  });

  it('a message that has left when another conversation becomes active stays until the room answers', async () => {
    vi.mocked(rest.uploadChatImages).mockResolvedValue([{ id: 'att1', file_name: 'a.png', content_type: 'image/png', size_bytes: 1 }]);
    useSupportChat.getState().openPanel();
    fake.state('online');
    fake.frame(ready({ messages: [staffMsg('m1')] }));
    const files = [png('a.png')];
    await useSupportChat.getState().send('kept', []);
    await useSupportChat.getState().send('refused', files);
    const [kept, refused] = fake.messages.map((m) => m.id);
    fake.frame({ v: 1, type: 'conversation', conversation: conv('c2') });
    expect(useSupportChat.getState().messages.map((m) => m.id)).toEqual([kept, refused]);
    expect(useSupportChat.getState().pending).toEqual({ [kept]: 'sending', [refused]: 'sending' });
    // Its image went up for the old conversation, so the room refuses it: back it goes.
    fake.frame({ v: 1, type: 'error', code: 'bad_frame', message: 'an image of this message is not available' });
    expect(useSupportChat.getState().lastFailedDraft).toMatchObject({ body: 'refused', files, why: 'other' });
    fake.frame({ v: 1, type: 'ack', id: kept, message: { ...staffMsg(kept), author_type: 'user' } });
    vi.advanceTimersByTime(20_000);
    expect(useSupportChat.getState().messages.map((m) => m.id)).toEqual([kept]);
    expect(useSupportChat.getState().lastFailedDraft?.body).toBe('refused');
  });

  it('closing the panel gives back the first message that still waits for its conversation', async () => {
    useSupportChat.getState().openPanel();
    fake.frame(ready({ conversation: conv('c1', { status: 'ended', ended_at: 5 }) }));
    const files = [png('a.png')];
    await useSupportChat.getState().send('new question', files);
    useSupportChat.getState().closePanel();
    expect(useSupportChat.getState()).toMatchObject({ queued: null, lastFailedDraft: { body: 'new question', files, why: 'other' } });
  });

  it('a ready for a different conversation replaces the thread instead of merging', () => {
    useSupportChat.getState().openPanel();
    fake.frame(ready({ messages: [staffMsg('m1')] }));
    fake.frame(ready({ conversation: conv('c2'), messages: [staffMsg('m9')] }));
    expect(useSupportChat.getState().messages.map((m) => m.id)).toEqual(['m9']);
  });

  it('viewConversation(id) loads that history over REST without touching the socket; null returns to active', async () => {
    vi.mocked(rest.fetchConversationMessages).mockResolvedValueOnce([staffMsg('h1')]);
    await useSupportChat.getState().viewConversation('old1');
    expect(rest.fetchConversationMessages).toHaveBeenCalledWith('old1');
    expect(created).toBe(0);
    expect(useSupportChat.getState().viewing).toBe('old1');
    expect(useSupportChat.getState().historyMessages.map((m) => m.id)).toEqual(['h1']);
    await useSupportChat.getState().viewConversation(null);
    expect(useSupportChat.getState()).toMatchObject({ viewing: null, historyMessages: [] });
    expect(created).toBe(0);
  });

  it('loadHistory fills history from REST without a socket', async () => {
    const item = { ...conv('old1', { status: 'ended' }), title: 'Hi', last_message_at: 3 };
    vi.mocked(rest.fetchConversations).mockResolvedValueOnce([item]);
    await useSupportChat.getState().loadHistory();
    expect(useSupportChat.getState().history).toEqual([item]);
    expect(created).toBe(0);
  });

  it('rate on the active conversation sends a rate frame; on a viewed one posts over REST with its id', async () => {
    useSupportChat.getState().openPanel();
    await useSupportChat.getState().rate(5, true, 'great');
    expect(fake.sent.at(-1)).toEqual({ v: 1, type: 'rate', stars: 5, solved: true, comment: 'great' });
    const item = { ...conv('old1', { status: 'ended' }), title: 'Hi', last_message_at: 3 };
    useSupportChat.setState({ history: [item] });
    await useSupportChat.getState().viewConversation('old1');
    const rating = { stars: 4, solved: false, comment: null, created_at: 9 };
    vi.mocked(rest.postRating).mockResolvedValueOnce(rating);
    const sentBefore = fake.sent.length;
    await useSupportChat.getState().rate(4, false, '');
    expect(rest.postRating).toHaveBeenCalledWith({ stars: 4, solved: false, conversation_id: 'old1' });
    expect(useSupportChat.getState().history[0].rating).toEqual(rating);
    expect(fake.sent).toHaveLength(sentBefore);
  });

  it('a REST rating refusal surfaces as lastError', async () => {
    await useSupportChat.getState().viewConversation('old1');
    vi.mocked(rest.postRating).mockRejectedValueOnce(new ApiError(409, JSON.stringify({ ok: false, error: 'rating_closed' })));
    await useSupportChat.getState().rate(4, false, '');
    expect(useSupportChat.getState().lastError).toBe('rating_closed');
  });

  it('opening another past conversation (or going back) clears a stale rating_closed', async () => {
    useSupportChat.setState({ lastError: 'rating_closed' });
    await useSupportChat.getState().viewConversation('old2');
    expect(useSupportChat.getState().lastError).toBeNull();
    useSupportChat.setState({ lastError: 'rating_closed' });
    await useSupportChat.getState().viewConversation(null);
    expect(useSupportChat.getState().lastError).toBeNull();
  });

  it('a conversation_empty error frame sets lastError and never fails a pending message', async () => {
    useSupportChat.getState().openPanel();
    fake.frame(ready({ messages: [] }));
    useSupportChat.setState({ pending: { m_p: 'sending' } });
    fake.frame({ v: 1, type: 'error', code: 'conversation_empty', message: 'x' });
    expect(useSupportChat.getState().lastError).toBe('conversation_empty');
    expect(useSupportChat.getState().pending).toEqual({ m_p: 'sending' });
  });

  it('error conversation_ended refreshes the summary and fails the pending send; other conversation codes set lastError', async () => {
    vi.mocked(rest.fetchChatSummary).mockResolvedValue({ available: true, chat: null, conversation: conv('c1', { status: 'ended' }), persona_online: false, staff_online: true, unread: 0 });
    useSupportChat.getState().openPanel();
    fake.frame(ready());
    await useSupportChat.getState().send('late', []);
    fake.frame({ v: 1, type: 'error', code: 'conversation_ended', message: 'ended' });
    expect(rest.fetchChatSummary).toHaveBeenCalled();
    // The ended screen takes the box away, so the message waits until that screen is there.
    expect(useSupportChat.getState().lastFailedDraft).toBeNull();
    await vi.waitFor(() => expect(useSupportChat.getState().lastFailedDraft).toMatchObject({ body: 'late', files: [], why: 'other' }));
    expect(useSupportChat.getState()).toMatchObject({ conversation: { status: 'ended' }, justEnded: true });
    useSupportChat.getState().takeFailedDraft();
    await useSupportChat.getState().send('next', []);
    fake.frame({ v: 1, type: 'error', code: 'too_many_conversations', message: 'x' });
    expect(useSupportChat.getState().lastError).toBe('too_many_conversations');
    // After an end the send opened a new conversation first; its refusal hands the text back.
    expect(useSupportChat.getState().lastFailedDraft).toMatchObject({ body: 'next', files: [], why: null });
    useSupportChat.getState().clearError();
    expect(useSupportChat.getState().lastError).toBeNull();
  });

  it('every message on its way to a conversation that has ended comes back at once, in order', async () => {
    vi.mocked(rest.fetchChatSummary).mockResolvedValue({ available: true, chat: null, conversation: conv('c1', { status: 'ended' }), persona_online: false, staff_online: true, unread: 0 });
    useSupportChat.getState().openPanel();
    fake.state('online');
    fake.frame(ready());
    await useSupportChat.getState().send('first', []);
    await useSupportChat.getState().send('second', []);
    fake.frame({ v: 1, type: 'error', code: 'conversation_ended', message: 'ended' });
    fake.frame({ v: 1, type: 'error', code: 'conversation_ended', message: 'ended' });
    await vi.waitFor(() => expect(useSupportChat.getState().lastFailedDraft).toMatchObject({ body: 'first\nsecond', files: [], why: 'other' }));
    expect(useSupportChat.getState().messages).toEqual([]);
    vi.advanceTimersByTime(20_000);
    expect(useSupportChat.getState().lastFailedDraft?.body).toBe('first\nsecond');
  });

  it('refreshSummary carries conversation and persona_online', async () => {
    vi.mocked(rest.fetchChatSummary).mockResolvedValueOnce({ available: true, chat: null, conversation: conv('c1', { persona: carl }), persona_online: true, staff_online: true, unread: 0 });
    await useSupportChat.getState().refreshSummary();
    expect(useSupportChat.getState()).toMatchObject({ conversation: { id: 'c1' }, persona: carl, personaOnline: true });
  });

  it('__reset clears attention', () => {
    useSupportChat.getState().__reset();
    expect(attention.clearAttention).toHaveBeenCalled();
  });
});
