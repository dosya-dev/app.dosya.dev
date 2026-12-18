import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useWorkspace } from '@/stores/workspace';
import { ACTIVE_REMOTE_STATUSES, useRemoteDownloads, type RemoteDownloadJob } from '@/stores/remote-downloads';
import { hadActiveJobs } from '@/lib/job-activity';
import { useT } from '@/lib/i18n';
import { formatBytes } from '@/lib/format-locale';
import { cn } from '@/lib/utils';
import { RateMeter, formatDuration, secondsLeft } from '@/lib/takeout/rate';
import { RemoteDownloadLimitRow } from '@/components/integrations/remote-download-limit';

const RADIUS = 5;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/** Thin decorative bar; the percentage beside it carries the value for screen readers. */
function Bar({ pct, className }: { pct: number | null; className?: string }) {
  return (
    <div aria-hidden className={cn('overflow-hidden rounded-full bg-muted', className)}>
      <div
        className={cn('h-full rounded-full bg-primary transition-[width] duration-500', pct === null && 'w-1/3 animate-pulse')}
        style={pct === null ? undefined : { width: `${pct}%` }}
      />
    </div>
  );
}

function Stat({ value, label, danger, className }: { value: number; label: string; danger?: boolean; className?: string }) {
  return (
    <div className={cn('flex flex-col-reverse px-3.5 py-2.5', className)}>
      <dt className="text-[11px] leading-tight text-muted-foreground">{label}</dt>
      <dd className={cn('text-base font-semibold tabular-nums', danger && 'text-destructive')}>{value}</dd>
    </div>
  );
}

/**
 * Small circular progress ring shown on the Integrations sidebar item while
 * remote downloads are running. Renders nothing when idle.
 *
 * Lists jobs on mount only when the last refresh in this browser saw one
 * running (lib/job-activity.ts): every other load of the app skips the
 * request. A download started from this client refreshes the store itself.
 */
export function RemoteDownloadIndicator() {
  const t = useT();
  const activeId = useWorkspace((s) => s.activeId);
  const jobs = useRemoteDownloads((s) => s.jobs);
  const limit = useRemoteDownloads((s) => s.limit);
  const refresh = useRemoteDownloads((s) => s.refresh);

  useEffect(() => {
    if (hadActiveJobs('remote')) void refresh();
  }, [refresh, activeId]);

  const active = jobs.filter((j) => ACTIVE_REMOTE_STATUSES.has(j.status));

  // Speed from the bytes this batch has fetched in total (finished jobs
  // included), so a job leaving the active set never reads as a slowdown.
  const meter = useRef<{ ws: string | null; m: RateMeter }>({ ws: activeId, m: new RateMeter() });
  if (meter.current.ws !== activeId) meter.current = { ws: activeId, m: new RateMeter() };
  const batchStart = active.reduce((min, j) => Math.min(min, j.created_at), Infinity);
  const batch = jobs.filter((j) => j.created_at >= batchStart);
  const fetched = batch.filter((j) => j.status !== 'error' && j.status !== 'cancelled').reduce((s, j) => s + j.bytes_done, 0);
  useEffect(() => {
    if (active.length > 0) meter.current.m.add(Date.now(), fetched);
  }, [fetched, active.length]);

  if (active.length === 0) return null;

  const sized = active.filter((j) => j.bytes_total);
  const totalBytes = sized.reduce((s, j) => s + (j.bytes_total ?? 0), 0);
  const doneBytes = sized.reduce((s, j) => s + j.bytes_done, 0);
  const pct = totalBytes > 0 ? Math.min(100, Math.floor((doneBytes / totalBytes) * 100)) : null;
  const bps = meter.current.m.bps();
  // Time left only when every job has a known size, or it would undercount.
  const left = sized.length === active.length ? secondsLeft(totalBytes - doneBytes, bps) : null;
  const queuedCount = active.filter((j) => j.status === 'queued').length;
  // Failures since this batch began: older ones are history on the page.
  const failedCount = batch.filter((j) => j.status === 'error').length;


  return (
    <Tooltip>
      <TooltipTrigger>
        <span className="ms-auto flex items-center" aria-label={t('common.accessibility.remoteDownloadsInProgress')}>
          <svg
            width="14"
            height="14"
            viewBox="0 0 14 14"
            className={pct === null ? 'animate-spin' : '-rotate-90'}
          >
            <circle cx="7" cy="7" r={RADIUS} fill="none" stroke="var(--border)" strokeWidth="2" />
            <circle
              cx="7"
              cy="7"
              r={RADIUS}
              fill="none"
              stroke="var(--primary)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={
                pct === null
                  ? `${CIRCUMFERENCE * 0.25} ${CIRCUMFERENCE * 0.75}`
                  : CIRCUMFERENCE
              }
              strokeDashoffset={pct === null ? 0 : CIRCUMFERENCE * (1 - pct / 100)}
              className="transition-[stroke-dashoffset] duration-500"
            />
          </svg>
        </span>
      </TooltipTrigger>
      <TooltipContent
        side="inline-end"
        sideOffset={10}
        arrowClassName="hidden"
        className="block w-80 max-w-none rounded-lg border bg-popover p-0 text-popover-foreground shadow-lg"
      >
        <div className="px-3.5 pt-3 pb-3">
          <p className="text-[11px] font-medium text-muted-foreground">{t('common.heading.remoteDownload')}</p>
          <div className="mt-1 flex items-baseline justify-between gap-3">
            <span className="text-xl font-semibold tabular-nums">{pct !== null ? `${pct}%` : '…'}</span>
            {bps !== null && (
              <span className="text-[11px] tabular-nums text-muted-foreground">{t('common.label.bpsS', { bps: formatBytes(bps) })}</span>
            )}
          </div>
          <Bar pct={pct} className="mt-2 h-1.5" />
          {totalBytes > 0 && (
            <p className="mt-1.5 text-[11px] tabular-nums text-muted-foreground">
              {left !== null
                ? t('common.label.itembytesuploadedItemfilesizeRemainingLeft', {
                    itemBytesUploaded: formatBytes(doneBytes), itemFileSize: formatBytes(totalBytes), remaining: formatDuration(left),
                  })
                : t('common.label.sentOfTotal', { sent: formatBytes(doneBytes), total: formatBytes(totalBytes) })}
            </p>
          )}
        </div>
        <dl className="grid grid-cols-3 border-t">
          <Stat value={active.length - queuedCount} label={t('integrations-remote-download.label.downloading')} />
          <Stat value={queuedCount} label={t('common.label.queued')} className="border-x" />
          <Stat value={failedCount} label={t('common.status.failed')} danger={failedCount > 0} />
        </dl>
        {limit && <RemoteDownloadLimitRow limit={limit} />}
        <Link
          to="/integrations/remote-download"
          className="flex items-center justify-between border-t px-3.5 py-2.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          {t('common.action.viewAll')}
          <ArrowRight className="size-3.5 rtl:rotate-180" />
        </Link>
      </TooltipContent>
    </Tooltip>
  );
}
