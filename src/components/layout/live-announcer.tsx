import { useEffect, useState } from 'react';
import { subscribeAnnouncements, type Politeness } from '@/lib/announce';

/**
 * The app's two visually hidden live regions (see lib/announce.ts). Mounted
 * once, in the root layout, so they exist before the first message arrives.
 * They sit beside the app, not inside it, and match lib/use-dialog's live
 * skip list, so an open dialog never makes them inert.
 */
export function LiveAnnouncer() {
  const [messages, setMessages] = useState<Record<Politeness, string>>({ polite: '', assertive: '' });

  useEffect(() => {
    const timers: Partial<Record<Politeness, ReturnType<typeof setTimeout>>> = {};
    const unsubscribe = subscribeAnnouncements((text, politeness) => {
      // Empty first, then the text: a region whose content does not change
      // is not read again, and the same words can be news a second time.
      setMessages((m) => ({ ...m, [politeness]: '' }));
      clearTimeout(timers[politeness]);
      timers[politeness] = setTimeout(() => setMessages((m) => ({ ...m, [politeness]: text })), 50);
    });
    return () => {
      clearTimeout(timers.polite);
      clearTimeout(timers.assertive);
      unsubscribe();
    };
  }, []);

  return (
    <>
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only" data-live-announcer data-testid="live-announcer">
        {messages.polite}
      </div>
      <div role="alert" aria-live="assertive" aria-atomic="true" className="sr-only" data-live-announcer data-testid="live-announcer-assertive">
        {messages.assertive}
      </div>
    </>
  );
}
