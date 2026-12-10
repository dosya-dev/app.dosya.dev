import { Bell, Check } from "lucide-react";
import { useEffect, useState, useCallback } from "react";
import { fetchList } from "../api/notifications";
import { groupByDay, type NotificationItem } from "../lib/notifications";
import { NotificationCard } from "../components/notifications/notification-card";
import { useT } from "../lib/i18n";
import { apiErrorMessage } from "../api/client";
import { ErrorState } from "../components/ui/error-state";
import { EmptyState } from "../components/ui/empty-state";

export default function NotificationsPage() {
  const t = useT();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [before, setBefore] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const now = Math.floor(Date.now() / 1000);

  const load = useCallback(async (cursor?: number) => {
    setLoading(true);
    setError(null);
    try {
      const { items: page, nextBefore } = await fetchList(cursor);
      setItems((prev) => (cursor ? [...prev, ...page] : page));
      setBefore(nextBefore);
      if (!nextBefore) setDone(true);
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const groups = groupByDay(items, now);

  return (
    <div className="max-w-2xl mx-auto p-4">
      <h1 className="text-xl font-semibold mb-4">{t('common.heading.notifications')}</h1>
      {items.length === 0 && loading && <p className="text-muted-foreground text-center py-12">{t('common.status.loading')}</p>}
      {items.length === 0 && !loading && error && (
        <ErrorState icon={Bell} title={t('notifications.error.weCouldNotLoadYourNotifications')} description={error} onRetry={() => load()} />
      )}
      {items.length > 0 && !loading && error && (
        <ErrorState inline icon={Bell} className="mb-3" description={error} onRetry={() => before && load(before)} />
      )}
      {items.length === 0 && !loading && !error && (
        <EmptyState icon={Check} cards="rows" title={t('notifications.empty.youReAllCaughtUp')} description={t('notifications.empty.sharesCommentsAndInvitesShowUpHere')} />
      )}
      <div className="border rounded-xl overflow-hidden divide-y">
        {groups.map((g) => (
          <div key={g.label}>
            <div className="px-3 pt-2 pb-1 text-[11px] uppercase tracking-wide text-muted-foreground bg-muted/30">{g.label}</div>
            {g.items.map((it) => <NotificationCard key={it.id} item={it} />)}
          </div>
        ))}
      </div>
      {!done && items.length > 0 && (
        <div className="text-center mt-4">
          <button className="text-sm px-3 py-1.5 rounded-md border hover:bg-muted" disabled={loading} onClick={() => before && load(before)}>
            {loading ? t('common.status.loading') : t('common.action.loadMore')}
          </button>
        </div>
      )}
    </div>
  );
}
