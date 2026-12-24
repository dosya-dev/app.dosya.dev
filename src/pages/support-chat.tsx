import { useEffect, useState } from 'react';
import { useSession } from '@/stores/session';
import { useSupportChat } from '@/stores/support-chat';
import { fetchChatMessages, fetchChatSummary } from '@/api/support-chat';
import { readAll } from '@/lib/support-chat/read-all';
import { useDocumentTitle } from '@/lib/page-title';
import { useT } from '@/lib/i18n';
import type { ChatMessage } from '@/lib/support-chat/types';
import { Thread } from '@/components/support-chat/thread';
import { ChatSurface } from '@/components/support-chat/chat-surface';

/** Live chat at page width. The floating panel hides on this route. */
export default function SupportChatPage() {
  const t = useT();
  useDocumentTitle(t('common.action.liveChat'));
  const enabled = useSession((s) => !!s.user?.features?.support_chat);
  const userId = useSession((s) => s.user?.id);
  // Read-only history for a lapsed plan (spec section 10); null until loaded or when there is none.
  const [history, setHistory] = useState<ChatMessage[] | null>(null);

  // Connection rule: if the panel was closed, open it so the socket connects,
  // and on leaving minimize it (socket stays, nothing floats). If it was already
  // open or minimized (e.g. "Open as a page"), it is left as found. Nothing here
  // ever calls closePanel, so moving between panel and page never reconnects.
  // Both effects are per person: signing out empties the chat while the page may stay.
  useEffect(() => {
    if (!enabled) return;
    const wasClosed = useSupportChat.getState().panel === 'closed';
    if (wasClosed) useSupportChat.getState().openPanel();
    return () => {
      // Signed out: the chat is closed already, and minimizing it would connect again for nobody.
      if (wasClosed && useSession.getState().user?.id === userId) useSupportChat.getState().minimizePanel();
    };
  }, [enabled, userId]);

  // The page renders the thread, so what arrives while it is up counts as seen.
  useEffect(() => {
    if (!enabled) return;
    useSupportChat.getState().setPageVisible(true);
    return () => useSupportChat.getState().setPageVisible(false);
  }, [enabled, userId]);

  // Not enabled: a lapsed plan still reads its history over REST (no socket, no
  // panel). A 404 means no chat at all and keeps the plain paid-plans line.
  useEffect(() => {
    if (enabled) return;
    let alive = true;
    (async () => {
      try {
        const summary = await fetchChatSummary();
        if (!alive || summary.available || !summary.chat) return;
        const messages = await readAll(fetchChatMessages);
        if (alive) setHistory(messages);
      } catch {
        // 404 or offline: nothing to show beyond the paid-plans line.
      }
    })();
    return () => { alive = false; };
  }, [enabled]);

  const paidPlansLine = t('support-chat.description.liveChatIsAvailableOnPaidPlans');

  if (!enabled && history === null) {
    return (
      <div className="mx-auto w-full max-w-3xl p-4 text-sm text-muted-foreground">
        {paidPlansLine}
      </div>
    );
  }

  if (enabled) {
    return (
      <div className="mx-auto flex h-full w-full max-w-3xl flex-col p-4">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-background">
          <ChatSurface variant="page" />
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex h-full w-full max-w-3xl flex-col gap-3 p-4">
      <h1 className="text-xl font-semibold">{t('support-chat.heading.dosyaSupport')}</h1>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-background">
        <Thread className="min-h-0 flex-1" messages={history ?? []} />
        <p className="border-t p-3 text-sm text-muted-foreground">{paidPlansLine}</p>
      </div>
    </div>
  );
}
