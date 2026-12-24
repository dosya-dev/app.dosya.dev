import { useState, useEffect, useCallback } from 'react';
import { IntegrationLayout } from '@/components/integrations/integration-layout';
import { api, apiErrorMessage, ApiError } from '@/api/client';
import { useWorkspace } from '@/stores/workspace';
import { getIntegration } from '@/lib/integrations';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/error-state';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table';
import { FolderPickerDialog } from '@/components/folder-picker-dialog';
import { Folder, Loader2, X, CloudDownload, RotateCw } from 'lucide-react';
import { timeAgo, humanSize } from '@/lib/helpers';
import { toast } from '@/lib/toast';
import { t, useT } from '@/lib/i18n';
import type { MessageKey } from '@/i18n/keys';
import { useRemoteDownloads, type RemoteDownloadLimit } from '@/stores/remote-downloads';
import { RemoteDownloadLimitStrip, limitState } from '@/components/integrations/remote-download-limit';

const meta = getIntegration('remote-download')!;
const POLL_MS = 3_000;
const ACTIVE = new Set(['queued', 'downloading', 'finalizing']);

/** The links in the box: one per line (spaces also split; commas are legal inside a URL), each once. */
export function parseLinks(text: string): string[] {
  return [...new Set(text.split(/\s+/).map((l) => l.trim()).filter(Boolean))];
}

interface Job {
  id: string;
  url: string;
  filename: string;
  status: 'queued' | 'downloading' | 'finalizing' | 'done' | 'error' | 'cancelled';
  bytes_total: number | null;
  bytes_done: number;
  folder_id?: string | null;
  error_code: string | null;
  file_id: string | null;
  created_at: number;
  /** False for a job somebody else started: only they can cancel, remove or repeat it. */
  mine?: boolean;
}

const ERROR_MESSAGES: Record<string, MessageKey> = {
  ssrf_blocked: 'integrations-remote-download.error.addressNotAllowed',
  not_a_file: 'integrations-remote-download.label.notADirectFileLink',
  unknown_size: 'integrations-remote-download.label.unknownFileSize',
  too_large: 'common.error.fileTooLarge',
  quota: 'integrations-remote-download.label.notEnoughStorage',
  source_changed: 'integrations-remote-download.label.fileChangedOnTheSourceServer',
  network: 'integrations-remote-download.error.connectionToTheSourceFailed',
  backup_locked: 'integrations-remote-download.label.destinationIsALockedBackup',
  // The server shows an active job nobody touched for an hour as failed (api
  // lib/remote-download/list.ts). Retry starts it again like any failure.
  stalled: 'common.label.interrupted',
};

function errorLabel(code: string | null): string {
  if (!code) return t('common.label.failed');
  if (code.startsWith('http_')) return t('integrations-remote-download.label.sourceReturnedHttpCodeslice', { codeSlice: code.slice(5) });
  return t(ERROR_MESSAGES[code] ?? 'common.label.failed');
}

function StatusBadge({ job }: { job: Job }) {
  const t = useT();
  if (job.status === 'done') return <Badge className="bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-400 text-[10px]">{t('integrations-remote-download.status.done')}</Badge>;
  if (job.status === 'error') return <Badge variant="destructive" className="text-[10px]" title={errorLabel(job.error_code)}>{t('common.status.failed')}</Badge>;
  if (job.status === 'cancelled') return <Badge variant="secondary" className="text-[10px]">{t('integrations-remote-download.status.cancelled')}</Badge>;
  return <Badge variant="secondary" className="text-[10px] capitalize">{job.status}</Badge>;
}

export default function RemoteDownloadPage() {
  const t = useT();
  const workspaceId = useWorkspace((s) => s.activeId);
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [limit, setLimit] = useState<RemoteDownloadLimit | null>(null);
  const [text, setText] = useState('');
  const [retrying, setRetrying] = useState<Set<string>>(new Set());
  const [folder, setFolder] = useState<{ id: string | null; name: string }>({ id: null, name: '' });
  const [pickerOpen, setPickerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // A failed first load used to fall through to "No remote downloads yet". A
  // failed poll keeps the rows already on screen.
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!workspaceId) return;
    try {
      const data = await api<{ ok: boolean; jobs: Job[]; limit?: RemoteDownloadLimit | null }>(`/api/remote-downloads?workspace_id=${workspaceId}`);
      setJobs(data.jobs ?? []);
      // The sidebar card shows the same figure.
      setLimit(data.limit ?? null);
      useRemoteDownloads.setState({ limit: data.limit ?? null });
      setLoadError(null);
    } catch (err) {
      setLoadError(apiErrorMessage(err));
    }
  }, [workspaceId]);

  useEffect(() => { load(); }, [load]);

  const hasActive = (jobs ?? []).some((j) => ACTIVE.has(j.status));
  const failedJobs = (jobs ?? []).filter((j) => j.status === 'error' && j.mine !== false);
  useEffect(() => {
    if (!hasActive) return;
    const id = setInterval(load, POLL_MS);
    return () => clearInterval(id);
  }, [hasActive, load]);

  const links = parseLinks(text);
  const limitReached = limit !== null && limitState(limit) === 'reached';

  function start(url: string, folderId: string | null) {
    return api<{ ok: boolean; job: Job }>('/api/remote-downloads', {
      method: 'POST',
      body: JSON.stringify({ url, workspace_id: workspaceId, folder_id: folderId }),
    }).then((d) => d.job);
  }

  // One request per link, in order: each one is checked by the server before
  // it is queued. A limit (429) stops the rest, which stay in the box with the
  // links that failed, so nothing typed is lost.
  async function submit() {
    if (!workspaceId || links.length === 0 || submitting) return;
    setSubmitting(true);
    const started: Job[] = [];
    const left: string[] = [];
    let firstError: unknown = null;
    let limited = false;
    for (let i = 0; i < links.length; i++) {
      try {
        started.push(await start(links[i], folder.id));
      } catch (err) {
        firstError ??= err;
        if (err instanceof ApiError && err.status === 429) {
          limited = true;
          left.push(...links.slice(i));
          break;
        }
        left.push(links[i]);
      }
    }
    if (started.length) {
      setJobs((prev) => [...started.reverse(), ...(prev ?? [])]);
      useRemoteDownloads.getState().refresh();
    }
    // A 429 may be the daily allowance: re-read it so the strip turns red
    // with the time to the next slot, rather than only a toast.
    if (started.length || limited) void load();
    setText(left.join('\n'));
    if (left.length === 0) {
      toast.success(
        started.length === 1 ? t('common.feedback.downloadStarted') : t('integrations-remote-download.feedback.countDownloadsStarted', { count: started.length }),
        t('integrations-remote-download.feedback.dosyaIsFetchingTheFileForYouYouCanClose'),
      );
    } else if (links.length === 1) {
      toast.error(t('integrations-remote-download.error.couldNotStartDownload'), apiErrorMessage(firstError));
    } else {
      toast.error(
        t('integrations-remote-download.error.failedOfTotalCouldNotStart', { failed: left.length, total: links.length }),
        apiErrorMessage(firstError),
      );
    }
    setSubmitting(false);
  }

  // A retry is a new job for the same link and folder; the failed row goes.
  async function retry(failed: Job[]) {
    if (!workspaceId || failed.length === 0) return;
    setRetrying((prev) => new Set([...prev, ...failed.map((j) => j.id)]));
    let firstError: unknown = null;
    for (const job of failed) {
      try {
        await start(job.url, job.folder_id ?? null);
        await api(`/api/remote-downloads/${job.id}?workspace_id=${workspaceId}`, { method: 'DELETE' }).catch(() => {});
      } catch (err) {
        firstError ??= err;
        if (err instanceof ApiError && err.status === 429) break;
      }
    }
    setRetrying((prev) => {
      const next = new Set(prev);
      for (const j of failed) next.delete(j.id);
      return next;
    });
    await load();
    useRemoteDownloads.getState().refresh();
    if (firstError) toast.error(t('integrations-remote-download.error.couldNotStartDownload'), apiErrorMessage(firstError));
  }

  async function removeJob(job: Job) {
    if (!workspaceId) return;
    try {
      await api(`/api/remote-downloads/${job.id}?workspace_id=${workspaceId}`, { method: 'DELETE' });
      await load();
      useRemoteDownloads.getState().refresh();
    } catch (err) {
      toast.error(t('integrations-remote-download.error.couldNotRemoveDownload'), apiErrorMessage(err));
    }
  }

  return (
    <IntegrationLayout icon={meta.icon} title={meta.title} description={meta.description}>
      <Card className="p-4 space-y-3">
        <p className="text-sm text-muted-foreground">
          {/* TODO(catalog): the source has a plain space in "Google Drive"; the shipped copy had a non-breaking one. */}
          {t('integrations-remote-download.description.pasteADirectHttpsLinkToAFileDosyaDownloadsIt').replace('Google Drive', 'Google\u00a0Drive')}
        </p>
        <Textarea
          aria-label={t('editor.tooltip.link')}
          aria-describedby="remote-download-hint"
          placeholder={'https://example.com/big-file.zip\nhttps://example.com/another-file.iso'}
          value={text}
          rows={2}
          className="max-h-60 font-mono text-[13px]"
          onChange={(e) => setText(e.target.value)}
          // Enter adds a line for the next link; Cmd/Ctrl+Enter starts them.
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); } }}
        />
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <p id="remote-download-hint" className="text-xs text-muted-foreground sm:me-auto">
            {t('integrations-remote-download.description.oneLinkPerLine')}
          </p>
          <Button variant="outline" className="max-w-full sm:max-w-64" onClick={() => setPickerOpen(true)}>
            <Folder className="size-4" /> <span className="truncate">{folder.id ? folder.name : t('common.label.home')}</span>
          </Button>
          <Button onClick={submit} disabled={links.length === 0 || submitting || limitReached}>
            {submitting ? <Loader2 className="size-4 animate-spin" /> : <CloudDownload className="size-4" />}
            {links.length > 1 ? t('integrations-remote-download.action.fetchCountFiles', { count: links.length }) : t('integrations-remote-download.action.fetchFile')}
          </Button>
        </div>
        {limit && <RemoteDownloadLimitStrip limit={limit} className="-mx-4 -mb-4 mt-3 rounded-b-[inherit]" />}
      </Card>

      {jobs === null && loadError !== null ? (
        <ErrorState inline icon={CloudDownload} description={loadError} onRetry={() => { setLoadError(null); void load(); }} />
      ) : jobs === null ? (
        <Skeleton className="h-24 w-full" />
      ) : jobs.length === 0 ? (
        <EmptyState size="inline" icon={CloudDownload} title={t('integrations-remote-download.label.noRemoteDownloadsYet')} description={t('integrations-remote-download.description.pasteADirectFileLinkAboveAndDosyaWillDownloadIt')} />
      ) : (
        <>
        {failedJobs.length > 1 && (
          <div className="flex justify-end">
            <Button variant="outline" size="sm" onClick={() => retry(failedJobs)} disabled={failedJobs.every((j) => retrying.has(j.id))}>
              <RotateCw className="size-3.5" /> {t('common.tooltip.retryAllFailed')}
            </Button>
          </div>
        )}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('common.label.fileTitleCase')}</TableHead>
              <TableHead>{t('common.column.status')}</TableHead>
              <TableHead>{t('integrations-remote-download.label.progress')}</TableHead>
              <TableHead>{t('integrations-remote-download.label.started')}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {jobs.map((job) => {
              const pct = job.bytes_total ? Math.floor((job.bytes_done / job.bytes_total) * 100) : 0;
              return (
                <TableRow key={job.id}>
                  <TableCell className="max-w-[220px] truncate" title={job.url}>{job.filename}</TableCell>
                  <TableCell><StatusBadge job={job} /></TableCell>
                  <TableCell className="min-w-[140px]">
                    {ACTIVE.has(job.status) ? (
                      <div className="space-y-1">
                        <div className="h-1.5 w-full rounded-full bg-muted">
                          <div className="h-1.5 rounded-full bg-primary transition-all" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="text-xs text-muted-foreground">
                          {humanSize(job.bytes_done)} / {job.bytes_total ? humanSize(job.bytes_total) : '-'}
                        </span>
                      </div>
                    ) : job.status === 'done' ? (
                      <span className="text-xs text-muted-foreground">{job.bytes_total ? humanSize(job.bytes_total) : ''}</span>
                    ) : job.status === 'error' ? (
                      <span className="text-xs text-destructive">{errorLabel(job.error_code)}</span>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">{timeAgo(job.created_at)}</TableCell>
                  <TableCell className="whitespace-nowrap text-end">
                    {job.status === 'error' && job.mine !== false && (
                      <Button variant="ghost" size="icon-xs" onClick={() => retry([job])} disabled={retrying.has(job.id)}
                        title={t('common.retry')} aria-label={t('common.retry')}>
                        {retrying.has(job.id) ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCw className="size-3.5" />}
                      </Button>
                    )}
                    {job.mine !== false && <Button variant="ghost" size="icon-xs" onClick={() => removeJob(job)}
                      title={ACTIVE.has(job.status) ? t('integrations-remote-download.action.cancelDownload') : t('common.action.removeFromList')}
                      aria-label={ACTIVE.has(job.status) ? t('integrations-remote-download.action.cancelDownload') : t('common.action.removeFromList')}>
                      <X className="size-3.5" />
                    </Button>}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        </>
      )}

      {pickerOpen && workspaceId && (
        <FolderPickerDialog
          open
          onClose={() => setPickerOpen(false)}
          workspaceId={workspaceId}
          selectedId={folder.id}
          onSelect={(id, name) => { setFolder({ id, name: id ? name : '' }); setPickerOpen(false); }}
          title={t('integrations-remote-download.tooltip.downloadIntoFolder')}
          confirmLabel={t('profile.label.select')}
        />
      )}
    </IntegrationLayout>
  );
}
