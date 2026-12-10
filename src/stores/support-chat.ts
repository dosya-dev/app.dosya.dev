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
import { isMuted, playReceive, playSend, setMuted } from '@/lib/support-chat/sounds';
import { clearAttention, setAttention } from '@/lib/support-chat/attention';
import type { ChatDiagnostics, ChatMessage, ClientFrame, Conversation, Persona, ServerFrame } from '@/lib/support-chat/types';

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
 */
export type ThreadMessage = ChatMessage & { persona?: Persona | null; previews?: LocalPreview[] };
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

// jsdom and some embedded webviews lack object URLs; the row then shows file names only.
function previewUrl(f: File): string {
  return typeof URL.createObjectURL === 'function' ? URL.createObjectURL(f) : '';
}
function revokePreview(url: string): void {
  if (url && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
}
const ackTimers = new Map<string, ReturnType<typeof setTimeout>>();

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
  /** Text of a message that failed to send, for the composer to restore. */
  lastFailedDraft: string | null;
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
  queued: { body: string; files: File[] } | null;
  openPanel: () => void;
  minimizePanel: () => void;
  closePanel: () => void;
  /** Reconnect after a page load when the persisted panel is not closed. */
  resume: () => void;
  refreshSummary: () => Promise<void>;
  send: (body: string, files: File[]) => Promise<void>;
  markSeen: () => void;
  setTyping: (on: boolean) => void;
  clearFailedDraft: () => void;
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
  lastFailedDraft: null as string | null,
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
  queued: null as { body: string; files: File[] } | null,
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

  function disconnect(): void {
    client?.close();
    client = null;
    clearAckTimers();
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
    for (const m of incoming) byId.set(m.id, m);
    return [...byId.values()].sort((a, b) => a.created_at - b.created_at);
  }

  function failPending(id: string): void {
    const t = ackTimers.get(id);
    if (t) clearTimeout(t);
    ackTimers.delete(id);
    const { pending, messages } = get();
    if (pending[id] !== 'sending') return;
    const failed = messages.find((m) => m.id === id);
    failed?.previews?.forEach((p) => revokePreview(p.url));
    const { [id]: _drop, ...rest } = pending;
    client?.discard(id);
    set({ pending: rest, messages: messages.filter((m) => m.id !== id), lastFailedDraft: failed?.body ?? null });
  }

  /** Removes an own row that never left (failed or abandoned upload) and frees its previews. */
  function dropRow(id: string): void {
    const row = get().messages.find((m) => m.id === id);
    row?.previews?.forEach((p) => revokePreview(p.url));
    const { [id]: _drop, ...rest } = get().pending;
    set({ pending: rest, messages: get().messages.filter((m) => m.id !== id) });
  }

  function failNewestPending(): void {
    const sending = Object.keys(get().pending).filter((id) => get().pending[id] === 'sending');
    const newest = sending[sending.length - 1];
    if (newest) failPending(newest);
  }

  /** A different conversation became active: the old thread and its cues go. */
  function resetThread(): void {
    clearAckTimers();
    set({ messages: [], pending: {}, unread: 0, typing: false, typingName: null, staffSeenAt: 0 });
    clearAttention();
  }

  function applyConversation(c: Conversation): void {
    const prev = get().conversation;
    if (prev && prev.id !== c.id) {
      resetThread();
      set({ justEnded: false, ratingSkipped: false });
    } else if (prev && prev.status !== 'ended' && c.status === 'ended' && chatOnScreen()) {
      set({ justEnded: true, ratingSkipped: false });
    }
    set({ conversation: c, persona: c.persona });
    // A message typed on the new-chat screen goes out once its conversation is open.
    const queued = get().queued;
    if (queued && c.status !== 'ended') {
      set({ queued: null });
      void get().send(queued.body, queued.files);
    }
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

  function onFrame(frame: ServerFrame): void {
    switch (frame.type) {
      case 'ready':
        applyConversation(frame.conversation);
        set({
          staffOnline: frame.staff_online,
          personaOnline: frame.persona_online,
          unread: frame.unread,
          notAvailable: false,
          messages: mergeMessages(frame.messages),
        });
        if (isSeen() && frame.unread > 0) seenNow();
        break;
      case 'message': {
        const m = frame.message;
        if (get().messages.some((x) => x.id === m.id)) break;
        set({ messages: mergeMessages([m]) });
        if (m.author_type !== 'staff') break;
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
      case 'ack': {
        const t = ackTimers.get(frame.id);
        if (t) clearTimeout(t);
        ackTimers.delete(frame.id);
        const previews = get().messages.find((m) => m.id === frame.id)?.previews;
        const messages = get().messages.filter((m) => m.id !== frame.id);
        const acked: ThreadMessage = previews ? { ...frame.message, previews } : frame.message;
        set({
          messages: [...messages, acked].sort((a, b) => a.created_at - b.created_at),
          pending: { ...get().pending, [frame.id]: 'sent' },
        });
        break;
      }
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
        if (frame.code === 'not_available') {
          set({ notAvailable: true });
          break;
        }
        if (CONVERSATION_ERRORS.has(frame.code)) {
          set({ lastError: frame.code as ConversationError });
          // The new conversation was refused (daily cap): the queued message returns to the composer.
          const queued = get().queued;
          if (queued) set({ queued: null, lastFailedDraft: queued.body });
          break;
        }
        if (frame.code === 'persona_required') break; // staff only
        failNewestPending();
        // The message landed on an ended conversation (staff ended it meanwhile): catch up.
        if (frame.code === 'conversation_ended') void get().refreshSummary();
        break;
      }
    }
  }

  function onEvent(e: ClientEvent): void {
    if (e.type === 'state') {
      set({ conn: e.state });
      return;
    }
    onFrame(e.frame);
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
      set({ panel: 'closed', queued: null });
      writePanel('closed');
      forgetEnded();
      disconnect();
    },
    resume: () => {
      if (get().panel !== 'closed') ensureClient();
    },

    refreshSummary: async () => {
      try {
        const r = await fetchChatSummary();
        if (r.conversation) applyConversation(r.conversation);
        set({
          staffOnline: r.staff_online, personaOnline: r.persona_online, unread: r.unread, notAvailable: !r.available,
          staffSeenAt: Math.max(get().staffSeenAt, r.chat?.staff_last_seen_at ?? 0),
        });
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) set({ notAvailable: true });
      }
    },

    send: async (body, files) => {
      // On the new-chat screen the last conversation has ended: open a new one, then send.
      if (get().conversation?.status === 'ended') {
        if (get().queued) return;
        set({ queued: { body, files }, viewing: null, historyMessages: [], lastError: null });
        ensureClient().send({ v: 1, type: 'start' });
        return;
      }
      const c = ensureClient();
      const id = newMessageId();
      const previews: LocalPreview[] = files.map((f, i) => ({ key: `${id}:${i}`, url: previewUrl(f), name: f.name }));
      // The row shows at once, images included; the upload runs behind it. Pending and the
      // optimistic row exist before the frame leaves, so an ack cannot beat them.
      const optimistic: ThreadMessage = {
        id, chat_id: '', author_type: 'user', author_id: null, author_name: null, kind: 'text', persona_id: null,
        body, meta: null, attachments: [], created_at: Math.floor(Date.now() / 1000), persona: null,
        ...(previews.length > 0 ? { previews } : {}),
      };
      set({
        pending: { ...get().pending, [id]: files.length > 0 ? 'uploading' : 'sending' },
        messages: [...get().messages, optimistic],
        lastFailedDraft: null,
      });
      if (!get().muted) playSend();

      let ids: string[] | undefined;
      if (files.length > 0) {
        try {
          ids = (await uploadChatImages(files)).map((a) => a.id);
        } catch (err) {
          if (err instanceof ApiError && err.status === 404) set({ notAvailable: true });
          dropRow(id);
          set({ lastFailedDraft: body });
          return;
        }
        // The panel closed or the conversation changed while uploading: the row is gone, send nothing.
        if (get().pending[id] !== 'uploading' || client !== c) {
          dropRow(id);
          return;
        }
        set({ pending: { ...get().pending, [id]: 'sending' } });
      }
      ackTimers.set(id, setTimeout(() => failPending(id), ACK_TIMEOUT_MS));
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

    clearFailedDraft: () => set({ lastFailedDraft: null }),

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
      try {
        const rating = await postRating({ stars, solved, ...extra, conversation_id: viewing });
        set({ history: get().history.map((h) => (h.id === viewing ? { ...h, rating } : h)), lastError: null });
      } catch (err) {
        const code = restErrorCode(err);
        if (code && CONVERSATION_ERRORS.has(code)) set({ lastError: code as ConversationError });
      }
    },

    loadHistory: async () => {
      // A failure used to be swallowed, so the sheet said "No conversations
      // yet". It now keeps the reason for the sheet's error state.
      set({ historyError: null });
      try {
        set({ history: await fetchConversations(), historyLoaded: true });
      } catch (err) {
        set({ historyError: apiErrorMessage(err) });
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
      disconnect();
      clearAttention();
      set({ panel: 'closed', ...initial(), muted: isMuted() });
    },
  };
});
