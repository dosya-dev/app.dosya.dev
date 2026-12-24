import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, StrictMode, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';

const h = vi.hoisted(() => ({ toastError: vi.fn(), upload: vi.fn() }));

vi.mock('@/lib/toast', () => ({ toast: { error: h.toastError, success: vi.fn(), info: vi.fn() } }));
vi.mock('@/api/support-chat', () => ({
  fetchChatSummary: vi.fn(),
  fetchChatMessages: vi.fn(async () => []),
  postChatMessage: vi.fn(),
  postChatSeen: vi.fn(async () => undefined),
  uploadChatImages: h.upload,
  chatSocketUrl: () => 'wss://x/socket',
  fetchConversations: vi.fn(async () => []),
  fetchConversationMessages: vi.fn(async () => []),
  endConversation: vi.fn(),
  startConversation: vi.fn(),
  postRating: vi.fn(),
}));
vi.mock('@/lib/support-chat/sounds', () => ({ playSend: vi.fn(), playReceive: vi.fn(), isMuted: () => false, setMuted: vi.fn() }));
vi.mock('@/lib/support-chat/attention', () => ({ setAttention: vi.fn(), clearAttention: vi.fn(), setAttentionLabel: vi.fn() }));

import { fetchChatSummary } from '@/api/support-chat';
import { ApiError } from '@/api/client';
import { useSession } from '@/stores/session';
import { __setClientFactory, useSupportChat } from '@/stores/support-chat';
import type { ClientEvent } from '@/lib/support-chat/client';
import type { Conversation, LiveMessage } from '@/lib/support-chat/types';
import SupportChatPage from '@/pages/support-chat';
import { ChatSurface } from './chat-surface';
import { Composer } from './composer';
import { SupportChatPanel } from './panel';

// The box of the live chat with the real store behind it: what is in it after a message failed.

const COULD_NOT_SEND = 'Could not send.';
const NO_CONNECTION = "Can't reach the server. Check your connection and try again.";
const TOO_LARGE = ['Image too large', 'Each image must be under 5 MB.'];
const NOT_AN_IMAGE = ['Not an image', 'Only PNG, JPEG, WebP, and GIF are allowed.'];
const TOO_MANY = ['Too many images', 'At most 10 images per message.'];

const sent: { body: string; ids?: string[] }[] = [];
let emit: (e: ClientEvent) => void;
let root: Root | null = null;
let host: HTMLDivElement;

const picture = (name: string, type = 'image/png', bytes = 3) => new File([new Uint8Array(bytes)], name, { type });
const box = () => host.querySelector('textarea')!;
const attached = () => [...host.querySelectorAll('img')].map((i) => i.alt);
const sendButton = () => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Send'))!;

async function type(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(), value);
    box().dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function pick(...files: File[]) {
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
}
async function paste(...files: File[]) {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { files } });
  await act(async () => { box().dispatchEvent(event); });
  return event;
}
async function send() {
  await act(async () => { sendButton().click(); });
}
async function render(el: ReactElement) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root!.render(el); });
}
const show = () => render(createElement(Composer));
function hide() {
  act(() => root?.unmount());
  root = null;
  host.remove();
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  URL.createObjectURL = vi.fn(() => 'blob:picture');
  URL.revokeObjectURL = vi.fn();
});
beforeEach(() => {
  sent.length = 0;
  h.toastError.mockReset();
  h.upload.mockReset();
  __setClientFactory((onEvent) => {
    emit = onEvent;
    return {
      connect: () => {}, close: () => {}, send: () => {}, discard: () => {},
      sendMessage: (body: string, ids?: string[], id = '') => { sent.push(ids ? { body, ids } : { body }); return id; },
    };
  });
  useSupportChat.getState().__reset();
  useSupportChat.getState().openPanel();
  emit({ type: 'state', state: 'online' });
});
afterEach(() => { hide(); __setClientFactory(null); });

describe('a message that could not be sent', () => {
  it.each([
    ['too large', new ApiError(413, '{"ok":false,"error":"Each image must be under 5 MB"}'), TOO_LARGE],
    ['not an image', new ApiError(400, '{"ok":false,"error":"Only PNG, JPEG, WebP, and GIF images are allowed"}'), NOT_AN_IMAGE],
    ['no connection', new TypeError('Failed to fetch'), [COULD_NOT_SEND, NO_CONNECTION]],
    ['a server error', new ApiError(500, 'boom'), [COULD_NOT_SEND]],
  ])('comes back with its images and says why: %s', async (_name, error, said) => {
    h.upload.mockRejectedValue(error);
    await show();
    await type('look at this');
    await pick(picture('a.png'), picture('b.png'));
    await send();
    expect(box().value).toBe('look at this');
    expect(attached()).toEqual(['a.png', 'b.png']);
    expect(h.toastError.mock.calls.map((c) => c.filter(Boolean))).toEqual([said]);

    // Nothing has to be picked again: the same message goes out on the next try.
    h.upload.mockResolvedValue([{ id: 'att1' }, { id: 'att2' }]);
    await send();
    expect(h.upload.mock.calls[1][0].map((f: File) => f.name)).toEqual(['a.png', 'b.png']);
    expect(sent).toEqual([{ body: 'look at this', ids: ['att1', 'att2'] }]);
    expect(box().value).toBe('');
    expect(attached()).toEqual([]);
  });

  it('keeps what was typed and attached meanwhile, behind the message that came back', async () => {
    let fail!: (e: unknown) => void;
    h.upload.mockReturnValue(new Promise((_, x) => { fail = x; }));
    await show();
    await type('first');
    await pick(picture('a.png'));
    await send();
    await type('second');
    await pick(picture('b.png'));
    await act(async () => { fail(new TypeError('Failed to fetch')); });
    expect(box().value).toBe('first\nsecond');
    expect(attached()).toEqual(['a.png', 'b.png']);
  });

  it('comes back after the images went up and the message itself was refused', async () => {
    h.upload.mockResolvedValue([{ id: 'att1' }]);
    await show();
    await type('look');
    await pick(picture('a.png'));
    await send();
    expect(sent).toEqual([{ body: 'look', ids: ['att1'] }]);
    await act(async () => { emit({ type: 'frame', frame: { v: 1, type: 'error', code: 'rate_limited', message: 'slow' } }); });
    expect(box().value).toBe('look');
    expect(attached()).toEqual(['a.png']);
    expect(h.toastError.mock.calls).toEqual([[COULD_NOT_SEND, undefined]]);
  });

  it('waits for the box when the chat was closed meanwhile, and is put back once', async () => {
    h.upload.mockReturnValue(new Promise(() => {}));
    await show();
    await type('look');
    await pick(picture('a.png'));
    await send();
    hide();
    useSupportChat.getState().closePanel();
    expect(h.toastError).not.toHaveBeenCalled();
    useSupportChat.getState().openPanel();
    await render(createElement(StrictMode, null, createElement(Composer)));
    expect(box().value).toBe('look');
    expect(attached()).toEqual(['a.png']);
    expect(h.toastError).toHaveBeenCalledTimes(1);
  });

  it('is in the box of the next conversation when support ended this one while it was on its way', async () => {
    const talk: Conversation = { id: 'c1', status: 'answered', persona: null, ended_by: null, ended_at: null, rating: null, started_at: 1 };
    const ended: Conversation = { ...talk, status: 'ended', ended_by: 'staff', ended_at: Math.floor(Date.now() / 1000) };
    vi.mocked(fetchChatSummary).mockResolvedValue({ available: true, chat: null, conversation: ended, persona_online: false, staff_online: true, unread: 0 });
    h.upload.mockResolvedValue([{ id: 'att1' }]);
    await render(createElement(MemoryRouter, null, createElement(ChatSurface, { variant: 'panel' })));
    await act(async () => { emit({ type: 'frame', frame: { v: 1, type: 'conversation', conversation: talk } }); });
    await type('one more thing');
    await pick(picture('a.png'));
    await send();
    await act(async () => { emit({ type: 'frame', frame: { v: 1, type: 'error', code: 'conversation_ended', message: 'ended' } }); });
    expect(host.querySelector('textarea')).toBeNull();
    await act(async () => { [...host.querySelectorAll('button')].find((b) => b.textContent === 'Start a new conversation')!.click(); });
    expect(box().value).toBe('one more thing');
    expect(attached()).toEqual(['a.png']);
    expect(h.toastError.mock.calls).toEqual([[COULD_NOT_SEND, undefined]]);
  });

  it('sends ten images at most: what is over after some came back waits in the box for the next message', async () => {
    let fail!: (e: unknown) => void;
    h.upload.mockReturnValueOnce(new Promise((_, x) => { fail = x; }));
    await show();
    await pick(...Array.from({ length: 8 }, (_, i) => picture(`a${i}.png`)));
    await send();
    await pick(picture('b1.png'), picture('b2.png'), picture('b3.png'));
    await act(async () => { fail(new TypeError('Failed to fetch')); });
    expect(attached()).toHaveLength(11);
    h.toastError.mockClear();
    h.upload.mockResolvedValue([]);
    await send();
    expect(h.upload.mock.calls[1][0].map((f: File) => f.name)).toEqual(['a0.png', 'a1.png', 'a2.png', 'a3.png', 'a4.png', 'a5.png', 'a6.png', 'a7.png', 'b1.png', 'b2.png']);
    expect(attached()).toEqual(['b3.png']);
    await send();
    expect(h.upload.mock.calls[2][0].map((f: File) => f.name)).toEqual(['b3.png']);
    expect(attached()).toEqual([]);
    expect(h.toastError).not.toHaveBeenCalled();
  });
});

describe('what is typed and attached but not sent', () => {
  const talk: Conversation = { id: 'c1', status: 'answered', persona: null, ended_by: null, ended_at: null, rating: null, started_at: 1 };
  const reply: LiveMessage = { id: 'm1', chat_id: 'c1', author_type: 'staff', author_id: 's', author_name: 'Sam', kind: 'text', persona_id: null, body: 'hello', meta: null, attachments: [], created_at: 10, persona: null };
  const USER = { id: 'u1', name: 'Una', email: 'una@dosya.dev', plan: { id: 'pro', name: 'Pro' }, features: { support_chat: true } };
  let go!: (to: string) => void;
  function Pages() {
    go = useNavigate();
    return createElement(Routes, null,
      createElement(Route, { path: '/support/chat', element: createElement(SupportChatPage) }),
      createElement(Route, { path: '*', element: createElement('div') }));
  }
  const chat = () => useSupportChat.getState();
  const press = (name: string) => act(async () => { host.querySelector<HTMLElement>(`button[aria-label="${name}"]`)!.click(); });

  beforeEach(async () => {
    useSession.setState({ user: USER as never });
    await render(createElement(MemoryRouter, { initialEntries: ['/files'] }, createElement(SupportChatPanel), createElement(Pages)));
    await act(async () => { emit({ type: 'frame', frame: { v: 1, type: 'ready', chat_id: 'c1', staff_online: true, persona_online: false, conversation: talk, messages: [reply], unread: 0 } }); });
    await type('half a question');
    await pick(picture('a.png'));
  });
  afterEach(() => { useSession.setState({ user: null }); });

  it.each([
    ['the panel is minimized', async () => { await press('Minimize'); }, async () => { chat().openPanel(); }],
    ['the panel is closed', async () => { await press('Close'); }, async () => { chat().openPanel(); }],
    ['a reply opens the minimized panel', async () => { await press('Minimize'); }, async () => {
      emit({ type: 'frame', frame: { v: 1, type: 'message', message: { ...reply, id: 'm2', body: 'are you there?' } } });
    }],
    ['the chat moves to its own page', async () => {}, async () => { go('/support/chat'); }],
    ['the chat page is left again', async () => { go('/support/chat'); }, async () => { go('/files'); }],
    ['an old conversation is looked at', async () => { await chat().viewConversation('c0'); }, async () => { await chat().viewConversation(null); }],
    ['support ends the conversation', async () => {
      emit({ type: 'frame', frame: { v: 1, type: 'conversation', conversation: { ...talk, status: 'ended', ended_by: 'staff', ended_at: Math.floor(Date.now() / 1000) } } });
    }, async () => { chat().startConversation(); }],
  ])('is still there when %s', async (_name, away, back) => {
    await act(away);
    await act(back);
    expect(box().value).toBe('half a question');
    expect(attached()).toEqual(['a.png']);
    expect(sent).toEqual([]);
    // Nor is it a message that failed: nothing is said about it.
    expect(h.toastError).not.toHaveBeenCalled();
  });

  it('is gone when the person signs out, also when the panel goes off the screen after that', async () => {
    await act(async () => { useSession.setState({ user: null }); });
    expect(host.querySelector('textarea')).toBeNull();
    await act(async () => { useSession.setState({ user: { ...USER, id: 'u2' } as never }); });
    await act(async () => { chat().openPanel(); });
    expect(box().value).toBe('');
    expect(attached()).toEqual([]);
  });
});

describe('images pasted into the box', () => {
  it('are attached like picked ones', async () => {
    await show();
    const event = await paste(picture('shot.png'), picture('photo.jpg', 'image/jpeg'));
    expect(event.defaultPrevented).toBe(true);
    expect(attached()).toEqual(['shot.png', 'photo.jpg']);
    expect(h.toastError).not.toHaveBeenCalled();
  });

  it('are refused with the reason when too large or of a kind we cannot show, and the good ones stay', async () => {
    await show();
    await paste(picture('big.png', 'image/png', 5 * 1024 * 1024 + 1), picture('photo.heic', 'image/heic'), picture('ok.webp', 'image/webp'));
    expect(attached()).toEqual(['ok.webp']);
    expect(h.toastError.mock.calls).toEqual([TOO_LARGE, NOT_AN_IMAGE]);
  });

  it('stop at ten with a word about it', async () => {
    await show();
    await paste(...Array.from({ length: 12 }, (_, i) => picture(`p${i}.png`)));
    expect(attached()).toHaveLength(10);
    expect(h.toastError.mock.calls).toEqual([TOO_MANY]);
  });

  it('leave pasted text to the browser', async () => {
    await show();
    const event = await paste();
    expect(event.defaultPrevented).toBe(false);
    expect(h.toastError).not.toHaveBeenCalled();
  });
});
