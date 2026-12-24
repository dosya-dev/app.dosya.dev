import { create } from "zustand";
import type { NotificationItem } from "../lib/notifications";
import { isUnread } from "../lib/notifications";
import * as apiNotif from "../api/notifications";
import { apiErrorMessage } from "../api/client";

/**
 * The newest notification seen so far. `lastLatestAt` is its time, 0 when the
 * inbox was empty, and null before the first poll.
 */
export interface SummaryBaseline {
  lastLatestId: string | null;
  lastLatestAt?: number | null;
}

export function applySummary(
  prev: SummaryBaseline,
  summary: { unread: number; latest: NotificationItem | null },
): { unread: number; hasNew: boolean } & Required<SummaryBaseline> {
  const { latest, unread } = summary;
  const seenAt = prev.lastLatestAt ?? (prev.lastLatestId === null ? null : 0);
  // The one now on top is older: the newest was dismissed, nothing arrived.
  if (!latest || (seenAt !== null && latest.created_at < seenAt)) {
    return { unread, lastLatestId: prev.lastLatestId, lastLatestAt: seenAt ?? 0, hasNew: false };
  }
  return {
    unread, lastLatestId: latest.id, lastLatestAt: latest.created_at,
    hasNew: seenAt !== null && latest.id !== prev.lastLatestId,
  };
}

interface NotifState {
  unread: number;
  items: NotificationItem[];
  open: boolean;
  loading: boolean;
  /** The last list load failed. Kept apart from an empty list so the bell never says "all caught up" when it simply could not ask. */
  loadError: string | null;
  lastLatestId: string | null;
  lastLatestAt: number | null;
  onNew?: (item: NotificationItem) => void;
  setOpen: (open: boolean) => void;
  setOnNew: (cb: (item: NotificationItem) => void) => void;
  refreshSummary: () => Promise<void>;
  loadList: () => Promise<void>;
  markItemRead: (id: string) => Promise<void>;
  markAll: () => Promise<void>;
  dismissItem: (id: string) => Promise<void>;
}

export const useNotifications = create<NotifState>((set, get) => ({
  unread: 0,
  items: [],
  open: false,
  loading: false,
  loadError: null,
  lastLatestId: null,
  lastLatestAt: null,
  setOpen: (open) => {
    set({ open });
    if (open) get().loadList();
  },
  setOnNew: (cb) => set({ onNew: cb }),
  refreshSummary: async () => {
    try {
      const summary = await apiNotif.fetchSummary();
      const next = applySummary(get(), summary);
      set({ unread: next.unread, lastLatestId: next.lastLatestId, lastLatestAt: next.lastLatestAt });
      if (next.hasNew && summary.latest) get().onNew?.(summary.latest);
    } catch { /* offline / transient - keep previous state */ }
  },
  loadList: async () => {
    set({ loading: true, loadError: null });
    try {
      const { items } = await apiNotif.fetchList();
      set({ items });
    } catch (e) {
      // Keep whatever was already listed, but remember the failure so an
      // empty list is not mistaken for "nothing to see".
      set({ loadError: apiErrorMessage(e) });
    }
    finally { set({ loading: false }); }
  },
  markItemRead: async (id) => {
    const wasUnread = !!get().items.find((i) => i.id === id && isUnread(i));
    set((s) => ({
      items: s.items.map((i) => (i.id === id ? { ...i, read_at: i.read_at ?? Math.floor(Date.now() / 1000) } : i)),
      unread: wasUnread ? Math.max(0, s.unread - 1) : s.unread,
    }));
    try { await apiNotif.markRead(id); } catch { get().refreshSummary(); }
  },
  markAll: async () => {
    set((s) => ({ items: s.items.map((i) => ({ ...i, read_at: i.read_at ?? Math.floor(Date.now() / 1000) })), unread: 0 }));
    try { await apiNotif.markAllRead(); } catch { get().refreshSummary(); }
  },
  dismissItem: async (id) => {
    const wasUnread = get().items.find((i) => i.id === id && isUnread(i));
    set((s) => ({ items: s.items.filter((i) => i.id !== id), unread: wasUnread ? Math.max(0, s.unread - 1) : s.unread }));
    try { await apiNotif.dismiss(id); } catch { get().refreshSummary(); }
  },
}));
