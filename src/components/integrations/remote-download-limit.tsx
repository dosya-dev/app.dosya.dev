import { Link } from 'react-router-dom';
import { AlertCircle, AlertTriangle } from 'lucide-react';
import type { RemoteDownloadLimit } from '@/stores/remote-downloads';
import { useT } from '@/lib/i18n';
import { richText } from '@/lib/rich-text';
import { formatNumber } from '@/lib/format-locale';
import { formatDuration } from '@/lib/takeout/rate';
import { cn } from '@/lib/utils';

/** Orange from this share of the allowance; red at the whole of it. */
export const NEAR_LIMIT_SHARE = 0.8;

export type LimitState = 'ok' | 'near' | 'reached';

export function limitState(limit: RemoteDownloadLimit): LimitState {
  if (limit.max <= 0 || limit.used >= limit.max) return 'reached';
  return limit.used / limit.max >= NEAR_LIMIT_SHARE ? 'near' : 'ok';
}

/** "frees up in 2 h 10 min" from the server's unix time; null when unknown or past. */
export function freesIn(limit: RemoteDownloadLimit, nowMs: number = Date.now()): string | null {
  if (limit.frees_at === null) return null;
  const seconds = limit.frees_at - Math.floor(nowMs / 1000);
  return seconds > 0 ? formatDuration(seconds) : null;
}

function Bar({ share, state, className }: { share: number; state: LimitState; className?: string }) {
  return (
    <div
      aria-hidden
      className={cn(
        'min-w-0 flex-1 overflow-hidden rounded-full',
        state === 'near' ? 'bg-warning/25' : state === 'reached' ? 'bg-destructive/20' : 'bg-border',
        className,
      )}
    >
      <div
        className={cn('h-full rounded-full transition-[width] duration-500', state === 'near' ? 'bg-warning' : state === 'reached' ? 'bg-destructive' : 'bg-primary')}
        style={{ width: `${Math.min(100, Math.round(share * 100))}%` }}
      />
    </div>
  );
}

/**
 * The strip along the bottom of the Remote download page's compose card:
 * how much of the daily allowance the last 24 hours used (rolling, so it is
 * never "today"), orange from 80 %, red with the time to the next free slot
 * once it is used up. A Free workspace also gets an Upgrade link.
 */
export function RemoteDownloadLimitStrip({ limit, className }: { limit: RemoteDownloadLimit; className?: string }) {
  const t = useT();
  const state = limitState(limit);
  const share = limit.max > 0 ? limit.used / limit.max : 1;
  const wait = state === 'reached' ? freesIn(limit) : null;
  const tone = state === 'near' ? 'text-warning' : state === 'reached' ? 'text-destructive' : 'text-muted-foreground';

  return (
    <div
      role="status"
      data-testid="remote-download-limit"
      data-state={state}
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-4 py-2.5 text-xs',
        state === 'near' ? 'bg-warning/5' : state === 'reached' ? 'bg-destructive/5' : 'bg-muted/40',
        className,
      )}
    >
      {state === 'near' && <AlertTriangle className="size-3.5 shrink-0 text-warning" aria-hidden />}
      {state === 'reached' && <AlertCircle className="size-3.5 shrink-0 text-destructive" aria-hidden />}
      <span className={cn('whitespace-nowrap tabular-nums', tone)}>
        {state === 'reached' && <strong className="font-semibold">{t('integrations-remote-download.label.dailyLimitReached')} </strong>}
        {richText(t('integrations-remote-download.label.usedOfMaxInTheLast24Hours'), {
          used: <strong className={cn('font-semibold', state === 'ok' && 'text-foreground')}>{formatNumber(limit.used)}</strong>,
          max: formatNumber(limit.max),
        })}
        {state === 'near' && <> {t('integrations-remote-download.label.nearlyAtYourDailyLimit')}</>}
        {wait && <> {t('integrations-remote-download.label.theNextSlotFreesUpInTime', { time: wait })}</>}
      </span>
      {state !== 'reached' && <Bar share={share} state={state} className="h-1" />}
      {state === 'ok' && limit.scope === 'workspace' && (
        <Link to="/billing" className="ms-auto whitespace-nowrap font-medium text-foreground underline underline-offset-2">
          {t('dashboard.action.upgradeNow')}
        </Link>
      )}
    </div>
  );
}

/** The same figure as one slim row in the sidebar popover. */
export function RemoteDownloadLimitRow({ limit }: { limit: RemoteDownloadLimit }) {
  const t = useT();
  const state = limitState(limit);
  const wait = state === 'reached' ? freesIn(limit) : null;
  if (state === 'reached') {
    return (
      <div data-testid="remote-download-limit" data-state={state} className="flex items-center gap-2 border-t bg-destructive/5 px-3.5 py-2 text-[11px] text-destructive">
        <AlertCircle className="size-3 shrink-0" aria-hidden />
        <span className="truncate">
          <strong className="font-semibold">{t('integrations-remote-download.label.dailyLimitReached')}</strong>
          {wait && <> {t('integrations-remote-download.label.theNextSlotFreesUpInTime', { time: wait })}</>}
        </span>
      </div>
    );
  }
  return (
    <div data-testid="remote-download-limit" data-state={state} className="flex items-center gap-2.5 border-t bg-muted/40 px-3.5 py-2 text-[11px] text-muted-foreground">
      <span className={cn('whitespace-nowrap tabular-nums', state === 'near' && 'text-warning')}>
        {richText(t('integrations-remote-download.label.usedOfMaxInTheLast24Hours'), {
          used: <strong className={cn('font-semibold', state === 'ok' && 'text-foreground')}>{formatNumber(limit.used)}</strong>,
          max: formatNumber(limit.max),
        })}
      </span>
      <Bar share={limit.max > 0 ? limit.used / limit.max : 1} state={state} className="h-[3px]" />
    </div>
  );
}
