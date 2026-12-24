import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Loader2, RotateCw, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { apiErrorMessage } from '@/api/client';
import {
  type CloudJob, type FailedImportItem, failedItemsCsvUrl, listFailedItems,
} from '@/api/cloud-import';
import { useCloudImports } from '@/stores/cloud-imports';
import { PROVIDER_LABELS } from '@/lib/cloud-providers';
import { formatNumber } from '@/lib/format-locale';
import { humanSize, shortDateTime } from '@/lib/helpers';
import { toast } from '@/lib/toast';
import { t, useT } from '@/lib/i18n';

/** A finished job is worth showing here only while something is left to act on. */
const RECENT_DAYS = 30;

export function needsAttention(job: CloudJob, now = Math.floor(Date.now() / 1000)): boolean {
  if (now - job.updated_at > RECENT_DAYS * 86_400) return false;
  if (job.status === 'failed') return true;
  return job.status === 'complete' && job.failed_files > 0;
}

/**
 * Why one file did not come in, in words a person can act on. The server
 * keeps the provider's and storage's own error text (the CSV carries it
 * verbatim); this maps the ones we know to a sentence and shows anything
 * else as it came.
 */
export function failureReason(error: string, provider: string): string {
  const label = PROVIDER_LABELS[provider] ?? provider;
  if (/no download URL \(404\)|itemNotFound|not_found|File not found/i.test(error)) {
    return t('common.description.noLongerInProvider', { provider: label });
  }
  if (/(?:download|export|list) failed \(5\d\d\)|operation was aborted|Network connection lost|timed out/i.test(error)) {
    return t('common.description.providerDidNotSendTheFile', { provider: label });
  }
  if (/multipart upload does not exist|uploadPart|completeMultipartUpload/i.test(error)) {
    return t('common.description.theUploadWasInterrupted');
  }
  if (/different file with this name|refused by a unique index/i.test(error)) {
    return t('common.description.aDifferentFileWithThisNameIsAlreadyThere');
  }
  return error || t('common.description.noReasonWasRecorded');
}

function JobSummary({ job }: { job: CloudJob }) {
  useT();
  const parts = [
    t('common.label.importedCompletedOfTotal', {
      completed: formatNumber(job.completed_files),
      total: formatNumber(job.total_files),
    }),
  ];
  if (job.failed_files > 0) {
    parts.push(t('common.label.countNotImported', { formatted: formatNumber(job.failed_files) }));
  }
  if ((job.existing_files ?? 0) > 0) {
    parts.push(t('common.label.countAlreadyInDosya', { formatted: formatNumber(job.existing_files ?? 0) }));
  }
  return <p className="text-xs text-muted-foreground tabular-nums">{parts.join(' · ')}</p>;
}

/**
 * Finished imports of one provider that left files behind, on that provider's
 * /integrations page - where the "import finished with problems" notification
 * sends people. Before this the page showed only RUNNING jobs, so the list of
 * what was missed and any way to try again ended with the notification.
 */
export function FinishedImportsCard({ provider }: { provider: string }) {
  const t = useT();
  const jobs = useCloudImports((s) => s.jobs);
  const retry = useCloudImports((s) => s.retry);
  const [open, setOpen] = useState<CloudJob | null>(null);
  const [retrying, setRetrying] = useState<string | null>(null);

  const finished = jobs.filter((j) => j.provider === provider && needsAttention(j)).slice(0, 3);
  if (finished.length === 0) return null;

  const onRetry = async (job: CloudJob) => {
    setRetrying(job.id);
    try {
      const n = await retry(job.id);
      setOpen(null);
      toast.success(
        job.status === 'failed' ? t('common.feedback.importResumed') : t('common.feedback.retryingCountFiles', { count: n, formatted: formatNumber(n) }),
        t('common.feedback.filesAlreadyInDosyaAreSkipped'),
      );
    } catch (err) {
      toast.error(t('common.error.couldNotRetryTheImport'), apiErrorMessage(err));
    } finally {
      setRetrying(null);
    }
  };

  return (
    <div className="space-y-3 rounded-lg border bg-card p-4" data-testid="finished-imports-card">
      <p className="text-xs font-semibold">{t('common.heading.recentImports')}</p>
      {finished.map((job) => (
        <div key={job.id} className="flex flex-wrap items-start justify-between gap-3 border-t pt-3 first-of-type:border-t-0 first-of-type:pt-0">
          <div className="min-w-0 space-y-0.5">
            <p className="flex items-center gap-1.5 text-sm font-medium">
              <TriangleAlert className="size-3.5 shrink-0 text-warning" aria-hidden />
              {job.status === 'failed'
                ? t('common.label.importStoppedOnDate', { date: shortDateTime(job.updated_at) })
                : t('common.label.importFinishedOnDate', { date: shortDateTime(job.updated_at) })}
            </p>
            {job.account_email && <p className="text-xs text-muted-foreground truncate">{job.account_email}</p>}
            <JobSummary job={job} />
            {job.status === 'failed' && job.error_message && (
              <p className="text-xs text-muted-foreground">{job.error_message}</p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {job.failed_files > 0 && (
              <Button variant="outline" size="sm" className="text-xs" onClick={() => setOpen(job)}>
                {t('common.action.seeWhichFiles')}
              </Button>
            )}
            <Button size="sm" className="text-xs" disabled={retrying === job.id} onClick={() => void onRetry(job)}>
              {retrying === job.id ? <Loader2 className="size-3 animate-spin" /> : <RotateCw className="size-3" />}
              {job.status === 'failed' ? t('common.action.resumeImport') : t('common.action.retryFailedFiles')}
            </Button>
          </div>
        </div>
      ))}
      <FailedFilesDialog
        job={open}
        onOpenChange={(o) => { if (!o) setOpen(null); }}
        retrying={open !== null && retrying === open.id}
        onRetry={() => { if (open) void onRetry(open); }}
      />
    </div>
  );
}

function FailedFilesDialog({ job, onOpenChange, retrying, onRetry }: {
  job: CloudJob | null;
  onOpenChange: (open: boolean) => void;
  retrying: boolean;
  onRetry: () => void;
}) {
  const t = useT();
  const [items, setItems] = useState<FailedImportItem[]>([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // A new job starts on page 1.
  useEffect(() => { setPage(1); setPages(1); setItems([]); }, [job?.id]);

  useEffect(() => {
    if (!job) return;
    let live = true;
    setLoading(true);
    setError(null);
    listFailedItems(job.id, page)
      .then((res) => {
        if (!live) return;
        setItems(res.items);
        setPages(res.pages);
        // The server answers the last page for one past the end.
        if (res.page !== page) setPage(res.page);
        listRef.current?.scrollTo({ top: 0 });
      })
      .catch((err) => { if (live) setError(apiErrorMessage(err)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [job?.id, page]); // eslint-disable-line react-hooks/exhaustive-deps

  const label = job ? (PROVIDER_LABELS[job.provider] ?? job.provider) : '';

  return (
    <Dialog open={job !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('common.heading.filesThatWerentImported')}</DialogTitle>
          <DialogDescription>
            {job && t('common.description.countFilesFromProviderDidNotComeIn', {
              count: job.failed_files, formatted: formatNumber(job.failed_files), provider: label,
            })}
          </DialogDescription>
        </DialogHeader>

        <div ref={listRef} className="relative max-h-[50vh] min-h-40 overflow-auto rounded-md border" data-testid="failed-files-list">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-muted/80 text-muted-foreground backdrop-blur">
              <tr>
                <th className="px-3 py-2 text-start font-medium">{t('common.label.name')}</th>
                <th className="px-3 py-2 text-start font-medium">{t('common.label.folder')}</th>
                <th className="px-3 py-2 text-start font-medium">{t('common.label.reason')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it, i) => (
                <tr key={i} className="border-t align-top">
                  <td className="px-3 py-2">
                    <span className="block max-w-56 truncate font-medium" title={it.name}>{it.name}</span>
                    <span className="text-muted-foreground tabular-nums">{humanSize(it.size_bytes)}</span>
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">
                    <span className="block max-w-48 truncate" title={it.folder ?? ''}>
                      {it.folder === null ? '-' : it.folder === '' ? t('common.label.workspaceRootCell') : it.folder}
                    </span>
                  </td>
                  <td className="px-3 py-2" title={it.error}>{job ? failureReason(it.error, job.provider) : it.error}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {loading && (
            <div className="absolute inset-0 flex items-center justify-center bg-background/60">
              <Loader2 className="size-4 animate-spin text-muted-foreground" />
            </div>
          )}
          {error && <p className="px-3 py-3 text-xs text-destructive">{error}</p>}
        </div>

        {pages > 1 && (
          <div className="flex items-center justify-center gap-2" data-testid="failed-files-pagination">
            <Button variant="outline" size="sm" aria-label={t('common.tooltip.previousPage')} disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}>
              <ChevronLeft className="size-4 rtl:-scale-x-100" />
            </Button>
            <span className="text-xs text-muted-foreground tabular-nums">
              {t('common.label.pagePageOfPaginationtotalPages', { page: formatNumber(page), pageCount: formatNumber(pages) })}
            </span>
            <Button variant="outline" size="sm" aria-label={t('common.tooltip.nextPage')} disabled={page >= pages || loading} onClick={() => setPage(page + 1)}>
              <ChevronRight className="size-4 rtl:-scale-x-100" />
            </Button>
          </div>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          {job && (
            <Button variant="outline" size="sm" render={<a href={failedItemsCsvUrl(job.id)} download />}>
              <Download className="size-3.5" /> {t('common.action.downloadListCsv')}
            </Button>
          )}
          <Button size="sm" disabled={retrying} onClick={onRetry}>
            {retrying ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCw className="size-3.5" />}
            {t('common.action.retryFailedFiles')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
