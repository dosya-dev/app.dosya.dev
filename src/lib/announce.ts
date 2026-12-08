/**
 * One screen-reader announcer for the whole app (ported from the desktop app).
 *
 * Status that only shows as colour, motion or a toast in a corner never
 * reaches a screen reader on its own. Code that owns such a change calls
 * `announce(message)`; the single `LiveAnnouncer` mounted in the root layout
 * puts it in a visually hidden live region, which assistive tech reads out
 * without moving focus. A region that is added to the page together with its
 * text is often not read at all, which is why the regions live in the root
 * layout from the first render instead of being created next to the message.
 *
 * Two regions: "polite" (role=status) waits for the reader to finish, for
 * results and confirmations; "assertive" (role=alert) interrupts, for errors.
 *
 * Throttled so it does not chatter: the same message is not repeated in the
 * same region inside `REPEAT_WINDOW_MS`.
 */

export const REPEAT_WINDOW_MS = 4000;

export type Politeness = 'polite' | 'assertive';

type Listener = (message: string, politeness: Politeness) => void;

const listeners = new Set<Listener>();
const last: Record<Politeness, { text: string; at: number }> = {
  polite: { text: '', at: -Infinity },
  assertive: { text: '', at: -Infinity },
};

/** Subscribe to announcements. Returns the unsubscribe function. */
export function subscribeAnnouncements(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True while a LiveAnnouncer is mounted to read announcements out. */
export function hasAnnouncer(): boolean {
  return listeners.size > 0;
}

/** Say `message` through a live region, unless it was just said there. */
export function announce(message: string, politeness: Politeness = 'polite', now: number = Date.now()): void {
  const text = message.trim();
  if (!text) return;
  const prev = last[politeness];
  if (text === prev.text && now - prev.at < REPEAT_WINDOW_MS) return;
  last[politeness] = { text, at: now };
  for (const listener of listeners) listener(text, politeness);
}

/** Test seam: forget the repeat guard. */
export function resetAnnouncements(): void {
  last.polite = { text: '', at: -Infinity };
  last.assertive = { text: '', at: -Infinity };
}
