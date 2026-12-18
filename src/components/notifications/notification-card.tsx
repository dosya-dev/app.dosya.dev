import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { X } from "lucide-react";
import { parseActions, relativeTime, isUnread, openDestination, type NotificationItem } from "../../lib/notifications";
import { useNotifications } from "../../stores/notifications";
import { NotificationIcon } from "./notification-icon";
import { useT } from "../../lib/i18n";
import { inviteTokenFromLink } from "../../lib/moderation";
import { BlockDialog, type BlockRequest } from "../moderation/block-dialog";

export function NotificationCard({ item }: { item: NotificationItem }) {
  const t = useT();
  const navigate = useNavigate();
  const markItemRead = useNotifications((s) => s.markItemRead);
  const dismissItem = useNotifications((s) => s.dismissItem);
  const setOpen = useNotifications((s) => s.setOpen);
  const actions = parseActions(item.actions);
  // "Block this person" on a workspace invitation (Guideline 1.2). The server
  // finds the inviter from the token, so the card never needs their id.
  const inviteToken = inviteTokenFromLink(item.type, item.link_path);
  const [blockRequest, setBlockRequest] = useState<BlockRequest | null>(null);
  const now = Math.floor(Date.now() / 1000);

  function goTo(path: string | null) {
    if (!path) return;
    markItemRead(item.id);
    setOpen(false);
    openDestination(path, navigate);
  }

  const unread = isUnread(item);
  const bodyId = `notification-${item.id}-body`;

  // The card's main action is a real button stretched over the card by its
  // ::after, so a click anywhere opens the notification as before, and Enter
  // and Space both work. The action and dismiss buttons are its siblings,
  // raised above that layer, never nested inside it.
  return (
    <div className={`group relative flex gap-3 px-3 py-2.5 hover:bg-muted/50 cursor-pointer ${unread ? "bg-muted/20" : ""}`}>
      <NotificationIcon icon={item.icon} category={item.category} priority={item.priority} unread={unread} />
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          <button
            type="button"
            className="min-w-0 truncate text-start text-sm font-medium outline-none after:absolute after:inset-0 after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
            aria-describedby={item.body ? bodyId : undefined}
            onClick={() => goTo(item.link_path)}
          >
            <span dir="auto">{item.title}</span>
            {unread && <span className="sr-only">{`, ${t('notifications.accessibility.unread')}`}</span>}
          </button>
          {unread && <span aria-hidden="true" className="mt-1 size-1.5 rounded-full bg-green-500 shrink-0" />}
          <span className="ms-auto text-xs text-muted-foreground shrink-0">{relativeTime(item.created_at, now)}</span>
        </div>
        {item.body && <p id={bodyId} dir="auto" className="text-sm text-muted-foreground line-clamp-2">{item.body}</p>}
        {(actions.length > 0 || inviteToken) && (
          <div className="relative z-[1] mt-1.5 flex gap-1.5">
            {actions.map((a, idx) => (
              <button
                key={idx}
                type="button"
                className="text-xs px-2 py-1 rounded-md border hover:bg-muted"
                onClick={() => {
                  if (a.handler === "dismiss") { dismissItem(item.id); return; }
                  goTo(a.params?.path ?? item.link_path);
                }}
              >
                {a.label}
              </button>
            ))}
            {inviteToken && (
              <button
                type="button"
                className="text-xs px-2 py-1 rounded-md border text-destructive hover:bg-destructive/10"
                onClick={() => setBlockRequest({ target: { inviteToken }, name: item.actor_name })}
              >
                {t('moderation.action.blockThisPerson')}
              </button>
            )}
          </div>
        )}
      </div>
      <button
        type="button"
        aria-label={t('common.action.dismiss')}
        className="relative z-[1] opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 self-start text-muted-foreground hover:text-foreground after:absolute after:-inset-1.5"
        onClick={() => dismissItem(item.id)}
      >
        <X className="size-3.5" />
      </button>
      <BlockDialog request={blockRequest} onClose={() => setBlockRequest(null)} onBlocked={() => dismissItem(item.id)} />
    </div>
  );
}
