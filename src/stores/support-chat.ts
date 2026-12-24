import { create } from 'zustand';
import { ApiError, apiErrorMessage } from '@/api/client';
import {
  chatSocketUrl,
  endConversation as restEndConversation,
  fetchChatMessages,
  fetchChatSummary,
  fetchConversationMessages,
  fetchConversations,
  postChatMessage,
  postChatSeen,
  postRating,
  startConversation as restStartConversation,
  uploadChatImages,
  type ConversationListItem,
} from '@/api/support-chat';
import { collectDiagnostics } from '@/lib/bug-report';
import {
  newMessageId,
  restErrorCode,
  SupportChatClient,
  type ChatErrorCode,
  type ClientEvent,
  type ConnState,
} from '@/lib/support-chat/client';
import { draftOf, joinDrafts, withoutStored, type Draft, type DraftPart, type FailedDraft, type SendFailure } from '@/lib/support-chat/draft';
import { readAll } from '@/lib/support-chat/read-all';
import { isMuted, playReceive, playSend, setMuted } from '@/lib/support-chat/sounds';
import { clearAttention, setAttention } from '@/lib/support-chat/attention';
import type { ChatDiagnostics, ChatMessage, ClientFrame, Conversation, Persona, ServerFrame } from '@/lib/support-chat/types';
import { useSession } from './session';

// Panel + live state for the in-house chat. The socket is lazy: nothing connects
// until the panel is open or minimized, and closing the panel disconnects.
// This store is the one owner of the chat's cues (sounds, tab title, favicon dot):
// the panel and the /support/chat page only render its state.

export type PanelState = 'closed' | 'open' | 'minimized';
/** A local image shown on an own row before (and after) its upload lands. */
export interface LocalPreview { key: string; url: string; name: string }
/**
 * A thread row: live messages carry their persona, REST and optimistic rows may not.
 * `previews` are the sender's own images as object URLs, kept after the ack so they do not reload.
 * `files` are the images themselves, kept only until the ack: a message that fails takes them back to the box.
 */
export type ThreadMessage = ChatMessage & { persona?: Persona | null; previews?: LocalPreview[]; files?: File[] };
/** uploading: images are on their way to the api and no frame has left yet. */
export type PendingState = 'uploading' | 'sending' | 'sent';
/**
 * Conversation-level refusals (start cap, rating window, rating too early, ending or rating an
 * empty conversation). They never fail a pending message; the UI explains the ones it can.
 */
export type ConversationError = Extract<ChatErrorCode, 'too_many_conversations' | 'not_ended' | 'rating_closed' | 'conversation_empty'>;

const PANEL_KEY = 'dosya.supportChat.panel';
const ACK_TIMEOUT_MS = 15_000;
const CONVERSATION_ERRORS: ReadonlySet<string> = new Set<ConversationError>(['too_many_conversations', 'not_ended', 'rating_closed', 'conversation_empty']);

interface ChatClient {
  connect(): void;
  close(): void;
  send(frame: ClientFrame): void;
  sendMessage(body: string, attachmentIds?: string[], id?: string): string;
  discard(id: string): void;
}
type ClientFactory = (onEvent: (e: ClientEvent) => void) => ChatClient;

const defaultFactory: ClientFactory = (onEvent) =>
  new SupportChatClient({
    socketUrl: chatSocketUrl,
    rest: {
      fetchMessages: fetchChatMessages,
      postMessage: postChatMessage,
      postSeen: postChatSeen,
      endConversation: restEndConversation,
      startConversation: restStartConversation,
      postRating,
    },
    onEvent,
    diagnostics: () => collectDiagnostics({ page: location.pathname }) as unknown as ChatDiagnostics,
  });

let factory: ClientFactory = defaultFactory;
/** Test seam: swap the client factory; null restores the real one. */
export function __setClientFactory(f: ClientFactory | null): void {
  factory = f ?? defaultFactory;
}

let client: ChatClient | null = null;
/** Raised by every reset: an answer asked for before it belongs to somebody who has left. */
let era = 0;

// jsdom and some embedded webviews lack object URLs; the row then shows file names only.
function previewUrl(f: File): string {
  return typeof URL.createObjectURL === 'function' ? URL.createObjectURL(f) : '';
}
function revokePreview(url: string): void {
  if (url && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
}
const ackTimers = new Map<string, ReturnType<typeof setTimeout>>();
/** The entry in `ackTimers` for the first message that waits for its conversation: it has no id yet. */
const QUEUED = 'queued';
/** Own messages handed to a connection that is not there yet. They have not left this device. */
const notLeft = new Set<string>();

/** Why an upload failed, as far as the person can do something about it. */
function uploadFailure(err: unknown): SendFailure | null {
  if (!(err instanceof ApiError)) return 'offline';
  if (err.status === 413) return 'too_large';
  if (err.status === 400) return 'not_image';
  if (err.status === 404) return null; // not on this plan: that line takes the place of the box
  return 'other';
}

function readPanel(): PanelState {
  try {
    const v = localStorage.getItem(PANEL_KEY);
    return v === 'open' || v === 'minimized' ? v : 'closed';
  } catch {
    return 'closed';
  }
}
function writePanel(p: PanelState): void {
  try { localStorage.setItem(PANEL_KEY, p); } catch { /* storage unavailable */ }
}

const visible = () => typeof document === 'undefined' || document.visibilityState === 'visible';

interface SupportChatState {
  panel: PanelState;
  conn: ConnState;
  staffOnline: boolean;
  unread: number;
  /** Unix seconds when staff last saw the thread; drives the Seen label. */
  staffSeenAt: number;
  messages: ThreadMessage[];
  typing: boolean;
  /** The persona typing, when staff answer as one. */
  typingName: string | null;
  notAvailable: boolean;
  pending: Record<string, PendingState>;
  /** What is typed and attached but not sent. Kept here, so that no screen that comes and goes takes it along. */
  box: Draft;
  /** A message that failed to send, text and images, for the composer to put back. */
  lastFailedDraft: FailedDraft | null;
  /** The active conversation (null until the room or the summary has said). */
  conversation: Conversation | null;
  /** Who is answering the active conversation; null shows "dosya support". */
  persona: Persona | null;
  personaOnline: boolean;
  /** Past and current conversations, newest first (loaded on demand). */
  history: ConversationListItem[];
  /** The conversations list has answered at least once (until then the sheet shows a loader, not "no conversations"). */
  historyLoaded: boolean;
  /** Why the last conversations list failed; null after one succeeds. */
  historyError: string | null;
  /** A history conversation shown read-only, or null for the active one. */
  viewing: string | null;
  historyMessages: ChatMessage[];
  muted: boolean;
  lastError: ConversationError | null;
  /** The /support/chat page renders the thread (counts as seen like an open panel). */
  pageVisible: boolean;
  /**
   * The active conversation ended while the chat was on screen. Only then does the ended
   * thread (with its rating ask) show; otherwise an ended conversation opens as a new chat.
   */
  justEnded: boolean;
  /** The person skipped the rating ask for the conversation that just ended. */
  ratingSkipped: boolean;
  /** A first message waiting for the new conversation its send started. */
  queued: DraftPart | null;
  openPanel: () => void;
  minimizePanel: () => void;
  closePanel: () => void;
  /** Reconnect after a page load when the persisted panel is not closed. */
  resume: () => void;
  refreshSummary: () => Promise<void>;
  send: (body: string, files: File[]) => Promise<void>;
  markSeen: () => void;
  setTyping: (on: boolean) => void;
  setBox: (change: Partial<Pick<Draft, 'body' | 'files'>>) => void;
  /** Puts the failed message into the box, in front of what was typed since, and says once what it was. */
  takeFailedDraft: () => FailedDraft | null;
  endConversation: () => void;
  startConversation: () => void;
  rate: (stars: number, solved: boolean, comment: string) => Promise<void>;
  loadHistory: () => Promise<void>;
  viewConversation: (id: string | null) => Promise<void>;
  toggleMute: () => void;
  setPageVisible: (on: boolean) => void;
  clearError: () => void;
  skipRating: () => void;
  __reset: () => void;
}

const initial = () => ({
  conn: 'idle' as ConnState,
  staffOnline: false,
  unread: 0,
  staffSeenAt: 0,
  messages: [] as ThreadMessage[],
  typing: false,
  typingName: null as string | null,
  notAvailable: false,
  pending: {} as Record<string, PendingState>,
  box: { body: '', files: [] } as Draft,
  lastFailedDraft: null as FailedDraft | null,
  conversation: null as Conversation | null,
  persona: null as Persona | null,
  personaOnline: false,
  history: [] as ConversationListItem[],
  historyLoaded: false,
  historyError: null as string | null,
  viewing: null as string | null,
  historyMessages: [] as ChatMessage[],
  lastError: null as ConversationError | null,
  pageVisible: false,
  justEnded: false,
  ratingSkipped: false,
  queued: null as DraftPart | null,
});

export const useSupportChat = create<SupportChatState>((set, get) => {
  function ensureClient(): ChatClient {
    if (client) return client;
    client = factory(onEvent);
    client.connect();
    return client;
  }

  function clearAckTimers(): void {
    for (const t of ackTimers.values()) clearTimeout(t);
    ackTimers.clear();
  }

  function stopWaiting(id: string): void {
    clearTimeout(ackTimers.get(id));
    ackTimers.delete(id);
  }

  function disconnect(): void {
    client?.close();
    client = null;
    clearAckTimers();
    notLeft.clear();
    set({ conn: 'idle', typing: false, typingName: null, pending: {} });
  }

  /** The active thread is rendered on a visible document (open panel or the page route). */
  function isSeen(): boolean {
    const { panel, pageVisible, viewing } = get();
    return visible() && viewing === null && (panel === 'open' || pageVisible);
  }

  function lastStaff(): ThreadMessage | undefined {
    return [...get().messages].reverse().find((m) => m.author_type === 'staff');
  }

  function reportSeen(): void {
    const m = lastStaff();
    if (m && client) client.send({ v: 1, type: 'seen', last_message_id: m.id });
  }

  /** Seen: tell the room, zero unread, drop the tab cues. */
  function seenNow(): void {
    reportSeen();
    set({ unread: 0 });
    clearAttention();
  }

  function mergeMessages(incoming: ThreadMessage[]): ThreadMessage[] {
    const byId = new Map(get().messages.map((m) => [m.id, m]));
    for (const m of incoming) {
      // An own row keeps its previews, so its images do not reload.
      const previews = byId.get(m.id)?.previews;
      byId.set(m.id, previews ? { ...m, previews } : m);
    }
    return [...byId.values()].sort((a, b) => a.created_at - b.created_at);
  }

  /**
   * The server has these messages. Nobody waits for them any longer, and one that came back to the
   * box and was not touched since leaves it, so that it is not sent a second time.
   */
  function arrived(stored: ThreadMessage[]): void {
    const ids = new Set(stored.map((m) => m.id));
    const pending = { ...get().pending };
    for (const id of ids) {
      stopWaiting(id);
      if (pending[id]) pending[id] = 'sent';
    }
    const { box, lastFailedDraft: failed } = get();
    const left = failed && withoutStored(failed, ids);
    set({
      messages: mergeMessages(stored),
      pending,
      box: withoutStored(box, ids),
      lastFailedDraft: failed && left && (left.body || left.files.length > 0) ? { ...left, why: failed.why } : null,
    });
  }

  function failPending(id: string, why: SendFailure | null, refused = false): void {
    stopWaiting(id);
    if (get().pending[id] !== 'sending') return;
    client?.discard(id);
    takeBack(id, why, refused);
  }

  function freePreviews(row: ThreadMessage | undefined): void {
    row?.previews?.forEach((p) => revokePreview(p.url));
  }

  /** Removes an own row that goes back to the box and frees its previews. */
  function dropRow(id: string): void {
    freePreviews(get().messages.find((m) => m.id === id));
    notLeft.delete(id);
    const { [id]: _drop, ...rest } = get().pending;
    set({ pending: rest, messages: get().messages.filter((m) => m.id !== id) });
  }

  /** Leaves a message for the composer, with the ones that already wait there. */
  function giveBack(message: DraftPart, why: SendFailure | null): void {
    const waiting = get().lastFailedDraft;
    set({ lastFailedDraft: { ...draftOf([...(waiting?.parts ?? []), message]), why: why ?? waiting?.why ?? null } });
  }

  /**
   * Takes an own row out of the thread and its text and images back to the box. A row that is gone
   * gives nothing: it went back earlier, or its person signed out and the next one must not see it.
   * Only a message the server refused is a new one when it is sent again.
   */
  function takeBack(id: string, why: SendFailure | null, refused = false): void {
    const row = get().messages.find((m) => m.id === id);
    dropRow(id);
    if (row) giveBack({ body: row.body, files: row.files ?? [], at: row.created_at, ...(refused ? {} : { id }) }, why);
  }

  /** The first message that waits for its conversation, taken out of the wait. */
  function takeQueued(): DraftPart | null {
    const queued = get().queued;
    stopWaiting(QUEUED);
    if (queued) set({ queued: null });
    return queued;
  }

  function takeBackQueued(why: SendFailure | null): void {
    const queued = takeQueued();
    if (queued) giveBack(queued, why);
  }

  /** Own rows in one state, oldest first. */
  function rowsIn(state: PendingState): string[] {
    return Object.keys(get().pending).filter((id) => get().pending[id] === state);
  }

  /**
   * Closing drops the connection, and with it whatever has not left: that must not look sent. A
   * message that has left stays: the server may have it, and its next list says so.
   */
  function takeBackUnsent(): void {
    for (const id of rowsIn('uploading')) takeBack(id, 'other');
    for (const id of rowsIn('sending').filter((sending) => notLeft.has(sending))) takeBack(id, 'other');
    takeBackQueued('other');
  }

  /** Own rows that were on their way when the panel closed. Only a list from the server says whether they arrived. */
  function unanswered(): ThreadMessage[] {
    return get().messages.filter((m) => m.chat_id === '' && !get().pending[m.id]);
  }

  /** Everything one conversation holds (null: the one the server calls current), or null when nothing answers in time. */
  function listOf(conversationId: string | null): Promise<ChatMessage[] | null> {
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve(null), ACK_TIMEOUT_MS);
      void readAll((after) => (conversationId ? fetchConversationMessages(conversationId, after) : fetchChatMessages(after)))
        .catch(() => null)
        .then((list) => { clearTimeout(t); resolve(list); });
    });
  }

  let settling = false;
  /** Without a live connection no list comes by itself: read one for the rows that wait for it. */
  async function settleUnanswered(): Promise<void> {
    const rows = unanswered();
    if (settling || rows.length === 0) return;
    settling = true;
    const list = await listOf(get().conversation?.id ?? null);
    settling = false;
    if (!list) return; // asked again after the next poll
    // Meanwhile the room, a new conversation or a sign-out may have settled them.
    const open = unanswered().filter((m) => rows.includes(m));
    arrived(list.filter((l) => open.some((m) => m.id === l.id)));
    for (const m of open) if (!list.some((l) => l.id === m.id)) takeBack(m.id, 'other');
  }

  /**
   * The same for rows of a conversation that is over: they are off the screen, so what its list does
   * not have goes back to the box. When nobody can say, too: better sent twice than lost.
   */
  async function settlePast(conversationId: string, rows: ThreadMessage[]): Promise<void> {
    const asked = era;
    const list = (await listOf(conversationId)) ?? [];
    if (asked !== era) return;
    for (const m of rows) {
      if (!list.some((l) => l.id === m.id)) giveBack({ body: m.body, files: m.files ?? [], at: m.created_at }, 'other');
    }
  }

  /**
   * A different conversation became active: the old thread and its cues go. A message that has
   * left stays until the room answers it; images still going up belong to the old conversation,
   * so their message goes back to the box.
   */
  function resetThread(past: string): void {
    for (const id of rowsIn('uploading')) takeBack(id, 'other');
    const leaving = rowsIn('sending');
    const open = unanswered();
    const { messages, box, lastFailedDraft } = get();
    // What came back is a new message here: the room knows an id in one conversation only.
    const asNew = <T extends Draft>(draft: T): T => ({ ...draft, parts: draft.parts?.map((p) => ({ ...p, id: undefined })) });
    messages.filter((m) => !leaving.includes(m.id)).forEach(freePreviews);
    set({
      messages: messages.filter((m) => leaving.includes(m.id)),
      pending: Object.fromEntries(leaving.map((id) => [id, 'sending' as const])),
      unread: 0, typing: false, typingName: null, staffSeenAt: 0,
      box: asNew(box),
      lastFailedDraft: lastFailedDraft && asNew(lastFailedDraft),
    });
    clearAttention();
    if (open.length > 0) void settlePast(past, open);
  }

  function applyConversation(c: Conversation): void {
    const prev = get().conversation;
    if (prev && prev.id !== c.id) {
      resetThread(prev.id);
      set({ justEnded: false, ratingSkipped: false });
    } else if (prev && prev.status !== 'ended' && c.status === 'ended' && chatOnScreen()) {
      set({ justEnded: true, ratingSkipped: false });
    }
    set({ conversation: c, persona: c.persona });
    // A message typed on the new-chat screen goes out once its conversation is open.
    if (c.status === 'ended') return;
    const queued = takeQueued();
    if (queued) void get().send(queued.body, queued.files);
  }

  /** The chat is rendered somewhere (open panel or the page route), visible or not. */
  function chatOnScreen(): boolean {
    const { panel, pageVisible } = get();
    return panel === 'open' || pageVisible;
  }

  /** Leaving the chat: next time an ended conversation opens as a new chat. */
  function forgetEnded(): void {
    set({ justEnded: false, ratingSkipped: false });
  }

  /** `status`: what the server answered when the frame stands for a plain request that failed (0: nothing). */
  function onFrame(frame: ServerFrame, status?: number): void {
    switch (frame.type) {
      case 'ready':
        applyConversation(frame.conversation);
        // A first message still waits: the connection that carried its "start" is gone. Asking twice opens one conversation.
        if (get().queued) client?.send({ v: 1, type: 'start' });
        arrived(frame.messages);
        // Not in the list: the connection was dead without saying so. Back to the box, not "sent" until the next reload.
        for (const m of unanswered()) takeBack(m.id, 'other');
        set({
          staffOnline: frame.staff_online,
          personaOnline: frame.persona_online,
          unread: frame.unread,
          notAvailable: false,
        });
        if (isSeen() && frame.unread > 0) seenNow();
        break;
      case 'message': {
        const m = frame.message;
        const known = get().messages.some((x) => x.id === m.id);
        // An own one shows as stored, also when its answer went to a connection that is gone.
        if (!known || m.author_type === 'user') arrived([m]);
        if (known || m.author_type !== 'staff') break;
        if (!get().muted) playReceive();
        if (get().panel === 'minimized') {
          get().openPanel();
        }
        if (isSeen()) {
          client?.send({ v: 1, type: 'delivered', message_id: m.id });
          client?.send({ v: 1, type: 'seen', last_message_id: m.id });
        } else {
          const unread = get().unread + 1;
          set({ unread });
          setAttention({ count: unread, personaName: m.persona?.name ?? get().persona?.name ?? null });
        }
        break;
      }
      case 'ack':
        arrived([frame.message]);
        break;
      case 'typing':
        if (frame.by === 'staff') set({ typing: frame.on, typingName: frame.on ? frame.persona_name : null });
        break;
      case 'presence':
        set({
          staffOnline: frame.staff_online,
          personaOnline: frame.persona_online,
          persona: frame.persona ?? get().conversation?.persona ?? null,
        });
        break;
      case 'conversation':
        applyConversation(frame.conversation);
        break;
      case 'seen':
        if (frame.by === 'staff') set({ staffSeenAt: frame.at });
        break;
      case 'error': {
        const sending = rowsIn('sending');
        if (frame.code === 'not_available') {
          set({ notAvailable: true });
          // Nothing gets an answer any more, and the plan line takes the place of the box.
          for (const id of sending) failPending(id, null);
          takeBackQueued(null);
          break;
        }
        if (CONVERSATION_ERRORS.has(frame.code)) {
          set({ lastError: frame.code as ConversationError });
          // The new conversation was refused (daily cap): the queued message returns to the composer.
          takeBackQueued(frame.code === 'too_many_conversations' ? null : 'other');
          break;
        }
        if (frame.code === 'persona_required') break; // staff only
        // What is on its way landed on an ended conversation (staff ended it meanwhile): catch up. Only
        // then does it go back: as long as the screen shows the conversation as open, it would be refused again.
        if (frame.code === 'conversation_ended') {
          const refused = frame.id ? [frame.id] : sending;
          void get().refreshSummary().then(() => { for (const id of refused) failPending(id, 'other', true); });
          break;
        }
        // An older server does not name the message: then it is the newest one.
        const failed = frame.id ?? sending[sending.length - 1];
        // The room, or a server that answers with a 4xx, has not stored it. A connection that ended or a
        // server in trouble says nothing about that.
        const refused = status === undefined ? get().conn !== 'closed' : status >= 400 && status < 500;
        const why = status === 0 ? 'offline' : 'other';
        // With nothing on its way, what failed is the new conversation the first message waits for.
        if (failed) failPending(failed, why, refused);
        else takeBackQueued(why);
        break;
      }
    }
  }

  function onEvent(e: ClientEvent): void {
    if (e.type === 'state') {
      // Whatever waited for the connection goes out with it.
      if (e.state === 'online' || e.state === 'polling') notLeft.clear();
      set({ conn: e.state });
      return;
    }
    if (e.type === 'polled') {
      void settleUnanswered();
      return;
    }
    onFrame(e.frame, e.status);
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (isSeen()) seenNow();
    });
  }

  return {
    panel: readPanel(),
    ...initial(),
    muted: isMuted(),

    openPanel: () => {
      set({ panel: 'open' });
      writePanel('open');
      ensureClient();
      if (isSeen()) seenNow();
    },
    minimizePanel: () => {
      set({ panel: 'minimized' });
      writePanel('minimized');
      ensureClient();
    },
    closePanel: () => {
      set({ panel: 'closed' });
      takeBackUnsent();
      writePanel('closed');
      forgetEnded();
      disconnect();
    },
    resume: () => {
      if (get().panel !== 'closed') ensureClient();
    },

    refreshSummary: async () => {
      const asked = era;
      try {
        const r = await fetchChatSummary();
        if (asked !== era) return;
        if (r.conversation) applyConversation(r.conversation);
        set({
          staffOnline: r.staff_online, personaOnline: r.persona_online, unread: r.unread, notAvailable: !r.available,
          staffSeenAt: Math.max(get().staffSeenAt, r.chat?.staff_last_seen_at ?? 0),
        });
      } catch (err) {
        if (asked === era && err instanceof ApiError && err.status === 404) set({ notAvailable: true });
      }
    },

    send: async (body, files) => {
      // On the new-chat screen the last conversation has ended: open a new one, then send.
      const at = Math.floor(Date.now() / 1000);
      if (get().conversation?.status === 'ended') {
        if (get().queued) { giveBack({ body, files, at }, 'other'); return; }
        set({ queued: { body, files, at }, viewing: null, historyMessages: [], lastError: null });
        ackTimers.set(QUEUED, setTimeout(() => takeBackQueued('offline'), ACK_TIMEOUT_MS));
        ensureClient().send({ v: 1, type: 'start' });
        return;
      }
      const c = ensureClient();
      const asked = era;
      const { box } = get();
      const again = box.parts?.length === 1 && box.body === body && box.files.length === files.length;
      const id = (again && box.parts?.[0].id) || newMessageId();
      const previews: LocalPreview[] = files.map((f, i) => ({ key: `${id}:${i}`, url: previewUrl(f), name: f.name }));
      // The row shows at once, images included; the upload runs behind it. Pending and the
      // optimistic row exist before the frame leaves, so an ack cannot beat them.
      const optimistic: ThreadMessage = {
        id, chat_id: '', author_type: 'user', author_id: null, author_name: null, kind: 'text', persona_id: null,
        body, meta: null, attachments: [], created_at: at, persona: null,
        ...(files.length > 0 ? { previews, files } : {}),
      };
      set({
        pending: { ...get().pending, [id]: files.length > 0 ? 'uploading' : 'sending' },
        messages: [...get().messages, optimistic],
      });
      if (!get().muted) playSend();

      let ids: string[] | undefined;
      if (files.length > 0) {
        try {
          ids = (await uploadChatImages(files)).map((a) => a.id);
        } catch (err) {
          if (asked !== era) return;
          if (err instanceof ApiError && err.status === 404) set({ notAvailable: true });
          takeBack(id, uploadFailure(err));
          return;
        }
        // The panel closed or the conversation changed while uploading: the message is back in the box, send nothing.
        if (get().pending[id] !== 'uploading' || client !== c) return;
        set({ pending: { ...get().pending, [id]: 'sending' } });
      }
      ackTimers.set(id, setTimeout(() => failPending(id, 'offline'), ACK_TIMEOUT_MS));
      if (get().conn !== 'online' && get().conn !== 'polling') notLeft.add(id);
      c.sendMessage(body, ids, id);
    },

    markSeen: () => {
      set({ unread: 0 });
      clearAttention();
      if (isSeen()) reportSeen();
    },

    setTyping: (on) => {
      client?.send({ v: 1, type: 'typing', on });
    },

    setBox: (change) => {
      const { body, files } = get().box;
      // Changed, it is no longer what came back.
      set({ box: { body, files, ...change } });
    },

    takeFailedDraft: () => {
      const { box, lastFailedDraft: failed } = get();
      if (failed) set({ lastFailedDraft: null, box: joinDrafts(box, failed) });
      return failed;
    },

    endConversation: () => {
      ensureClient().send({ v: 1, type: 'end' });
    },

    startConversation: () => {
      set({ viewing: null, historyMessages: [], lastError: null });
      // After an end, "start" only clears the screen: the conversation opens with the first
      // message, so a new chat nobody writes in uses none of the daily allowance.
      if (get().conversation?.status === 'ended') {
        forgetEnded();
        return;
      }
      ensureClient().send({ v: 1, type: 'start' });
    },

    rate: async (stars, solved, comment) => {
      const text = comment.trim();
      const extra = text ? { comment: text } : {};
      const viewing = get().viewing;
      if (viewing === null || viewing === get().conversation?.id) {
        // The room answers with a conversation frame carrying the rating.
        ensureClient().send({ v: 1, type: 'rate', stars, solved, ...extra });
        return;
      }
      // A past conversation: REST names it; the socket only rates the active one.
      const asked = era;
      try {
        const rating = await postRating({ stars, solved, ...extra, conversation_id: viewing });
        if (asked === era) set({ history: get().history.map((h) => (h.id === viewing ? { ...h, rating } : h)), lastError: null });
      } catch (err) {
        const code = restErrorCode(err);
        if (asked === era && code && CONVERSATION_ERRORS.has(code)) set({ lastError: code as ConversationError });
      }
    },

    loadHistory: async () => {
      // A failure used to be swallowed, so the sheet said "No conversations
      // yet". It now keeps the reason for the sheet's error state.
      set({ historyError: null });
      const asked = era;
      try {
        const history = await fetchConversations();
        if (asked === era) set({ history, historyLoaded: true });
      } catch (err) {
        if (asked === era) set({ historyError: apiErrorMessage(err) });
      }
    },

    viewConversation: async (id) => {
      // A refusal (rating_closed, say) belongs to the conversation it came from, not the next one shown.
      if (id === null || id === get().conversation?.id) {
        set({ viewing: null, historyMessages: [], lastError: null });
        if (isSeen()) seenNow();
        return;
      }
      set({ viewing: id, historyMessages: [], lastError: null });
      try {
        const messages = await fetchConversationMessages(id);
        if (get().viewing === id) set({ historyMessages: messages });
      } catch { /* stays empty; the sheet can be reopened */ }
    },

    toggleMute: () => {
      const muted = !get().muted;
      setMuted(muted);
      set({ muted });
    },

    setPageVisible: (on) => {
      set({ pageVisible: on });
      if (!on && get().panel !== 'open') forgetEnded();
      if (on && isSeen()) seenNow();
    },

    clearError: () => set({ lastError: null }),

    skipRating: () => set({ ratingSkipped: true }),

    __reset: () => {
      era++;
      disconnect();
      clearAttention();
      get().messages.forEach(freePreviews);
      set({ panel: 'closed', ...initial(), muted: isMuted() });
    },
  };
});

// The next person in this tab (the session ran out, or another tab signed somebody else in) gets an
// empty chat. The first answer after a page load is nobody leaving: a panel left open stays open.
useSession.subscribe((session, before) => {
  if (before.user && before.user.id !== session.user?.id) useSupportChat.getState().__reset();
});
