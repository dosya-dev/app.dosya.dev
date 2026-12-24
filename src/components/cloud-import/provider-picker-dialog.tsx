import { useEffect, useState } from 'react';
import { Folder, File as FileIcon, Loader2, Plug } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import { API_BASE, apiErrorMessage } from '@/api/client';
import { listAccounts, type CloudAccount, type CloudEntryDto } from '@/api/cloud-import';
import { useCloudImports } from '@/stores/cloud-imports';
import { useWorkspace } from '@/stores/workspace';
import { toast } from '@/lib/toast';
import { useT } from '@/lib/i18n';
import { PROVIDER_LABELS } from '@/lib/cloud-providers';
import { useCloudBrowser } from './use-cloud-browser';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  provider: string;
  /** Destination folder in dosya. null = workspace root. */
  destFolderId: string | null;
  destLabel?: string;
  /**
   * Preselect this account when it belongs to `provider` (the per-account
   * Import buttons on the /integrations setup pages). Absent or stale ids
   * fall back to the keep-or-first behavior below.
   */
  initialAccountId?: string | null;
}

/**
 * Lets a user browse a connected cloud account and pick files/folders to
 * import into dosya. This is the first (and, until more providers land, only)
 * UI that reaches the cloud-import engine - connecting an account previously
 * led nowhere.
 *
 * Folder structure is preserved by the backend during discovery: ticking a
 * folder imports its whole subtree intact, so this dialog never needs to
 * expand a folder before it can be selected.
 */
export function ProviderPickerDialog({
  open, onOpenChange, provider, destFolderId, destLabel, initialAccountId,
}: Props) {
  const t = useT();
  const workspaceId = useWorkspace((s) => s.activeId);
  const start = useCloudImports((s) => s.start);

  const [accounts, setAccounts] = useState<CloudAccount[]>([]);
  const [accountsLoaded, setAccountsLoaded] = useState(false);
  // listAccounts had no .catch: a failure left the spinner turning forever.
  const [accountsError, setAccountsError] = useState<string | null>(null);
  const [accountsReload, setAccountsReload] = useState(0);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setAccountsLoaded(false);
    setAccountsError(null);
    void listAccounts().then((all) => {
      // If `open`/`provider` changed again before this resolved, this
      // response belongs to a request that's no longer current - applying it
      // would stomp whatever the newer effect run already set.
      if (cancelled) return;
      const mine = all.filter((a) => a.provider === provider);
      setAccounts(mine);
      // An explicit initialAccountId (per-account Import buttons) wins when
      // it belongs to this provider. Otherwise keep the current selection
      // only if it still belongs to THIS provider's accounts - files.tsx
      // swaps `provider` on one persistent dialog instance, so a plain
      // `current ?? ...` would keep the other provider's account id alive
      // across the switch.
      setAccountId((current) => {
        if (initialAccountId && mine.some((a) => a.id === initialAccountId)) return initialAccountId;
        return mine.some((a) => a.id === current) ? current : mine[0]?.id ?? null;
      });
      setAccountsLoaded(true);
    }).catch((err) => {
      if (!cancelled) setAccountsError(apiErrorMessage(err));
    });
    return () => { cancelled = true; };
  }, [open, provider, initialAccountId, accountsReload]);

  const browser = useCloudBrowser(accountId);
  const connectUrl = `${API_BASE}/api/cloud/connect/${provider}`;
  const providerLabel = PROVIDER_LABELS[provider] ?? provider;

  // Reopening the dialog must not resurrect a stale browse (crumbs/selection/
  // notices left over from before it was closed) - matches
  // folder-picker-dialog.tsx's own open-keyed reset convention. browser.reset
  // is stable (useCallback([]) inside useCloudBrowser), so this only actually
  // does anything on a real open transition, not on every render. Depending
  // on the whole `browser` object instead (as exhaustive-deps would prefer)
  // would be wrong here: it's a new object every render, so the effect would
  // re-fire - and wipe crumbs/selection - on every render while open stays
  // true, breaking normal navigation.
  useEffect(() => {
    if (open) browser.reset();
  }, [open, browser.reset]); // eslint-disable-line react-hooks/exhaustive-deps

  const isSelected = (id: string) => browser.selection.some((e) => e.id === id);

  async function onImport() {
    if (!workspaceId || !accountId) return;
    setStarting(true);
    try {
      await start({
        accountId,
        workspaceId,
        destFolderId,
        selection: browser.selection,
      });
      const account = accounts.find((a) => a.id === accountId);
      toast.success(
        t('common.feedback.importStarted'),
        account ? t('common.feedback.fromAccountaccountEmail', { from: account.account_email }) : undefined,
      );
      browser.clearSelection();
      onOpenChange(false);
    } catch (err) {
      // MINOR 12 (2026-07-30 review): createImport can reject with a real
      // 4xx (e.g. a stale/disconnected account, a since-deleted destination
      // folder) - without this, `void onImport()` at the call site left that
      // rejection unhandled: the dialog just sat there, `starting` reverted
      // via `finally` below, but the user saw no explanation at all. Keep
      // the dialog open (so the selection isn't lost) and surface the error.
      toast.error(t('common.error.importFailedToStart'), apiErrorMessage(err, t('common.error.theImportCouldNotBeStarted')));
    } finally {
      setStarting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('common.heading.importFromProviderlabel', { providerLabel })}</DialogTitle>
        </DialogHeader>

        {!accountsLoaded && accountsError !== null ? (
          <ErrorState compact icon={Plug} className="px-0" description={accountsError} onRetry={() => setAccountsReload((n) => n + 1)} />
        ) : !accountsLoaded ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </div>
        ) : accounts.length === 0 ? (
          <EmptyState
            size="compact"
            icon={Plug}
            className="px-0"
            title={t('common.description.noAccountConnectedYet')}
            description={t('common.empty.connectAnAccountToPickFilesFromIt')}
            actions={(
              <Button className="h-9 rounded-full px-4 text-[13px]" nativeButton={false} render={<a href={connectUrl} />}>
                {t('common.action.connectAnAccount')}
              </Button>
            )}
          />
        ) : browser.reconnectRequired ? (
          <div className="py-8 text-center text-sm text-muted-foreground">
            <p>{t('common.description.thisAccountNeedsToBeReconnectedBeforeYouCanImport')}</p>
            <Button className="mt-3" nativeButton={false} render={<a href={connectUrl} />}>
              {t('common.action.reconnect')}
            </Button>
          </div>
        ) : (
          <>
            {accounts.length > 1 && (
              <select
                className="w-full rounded-md border bg-background px-2 py-1.5 text-sm"
                value={accountId ?? ''}
                onChange={(e) => {
                  // Switching accounts has the same root cause as reopening:
                  // a folder id and a selection made in account A mean
                  // nothing (or worse, the wrong thing) in account B.
                  setAccountId(e.target.value);
                  browser.reset();
                }}
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.account_email}</option>
                ))}
              </select>
            )}

            {/* Breadcrumb trail */}
            <div
              data-testid="cloud-import-breadcrumbs"
              className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground"
            >
              {browser.crumbs.map((crumb, index) => (
                <span key={`${crumb.id}-${index}`} className="flex items-center gap-1">
                  {index > 0 && <span aria-hidden>/</span>}
                  <button
                    type="button"
                    className="max-w-48 truncate hover:text-foreground hover:underline"
                    title={crumb.name || undefined}
                    onClick={() => browser.goTo(index)}
                  >
                    {crumb.id === '' ? t('common.label.home') : crumb.name}
                  </button>
                </span>
              ))}
            </div>

            {browser.rateLimitedSeconds !== null && (
              <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-warning dark:text-amber-400">
                {t('common.description.providerlabelIsBrieflyRateLimitingRequestsRetryingAutomaticallyInBrowserratelimitedsecondsS', {
                  providerLabel,
                  browserRateLimitedSeconds: String(browser.rateLimitedSeconds),
                })}
              </p>
            )}

            {browser.error && !browser.reconnectRequired && browser.rateLimitedSeconds === null && (
              <div className="flex items-center justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <span>{browser.error}</span>
                <Button variant="ghost" size="xs" onClick={() => browser.reload()}>{t('common.retry')}</Button>
              </div>
            )}

            <div className="max-h-80 overflow-y-auto rounded-md border">
              {browser.loading && browser.entries.length === 0 ? (
                <div className="flex items-center justify-center py-8">
                  <Loader2 className="size-5 animate-spin text-muted-foreground" />
                </div>
              ) : (
                <>
                  {browser.entries.map((entry: CloudEntryDto) => (
                    <div
                      key={entry.id}
                      className="flex items-center gap-2 border-b px-3 py-2 text-sm last:border-b-0"
                    >
                      <Checkbox
                        checked={isSelected(entry.id)}
                        disabled={entry.unsupported}
                        onCheckedChange={() => browser.toggle(entry)}
                        aria-label={t('common.accessibility.selectName', { name: entry.name })}
                      />
                      {entry.kind === 'folder'
                        ? <Folder className="size-4 shrink-0 text-muted-foreground" />
                        : <FileIcon className="size-4 shrink-0 text-muted-foreground" />}
                      {entry.kind === 'folder' ? (
                        <button
                          type="button"
                          dir="auto"
                          className="truncate hover:underline"
                          onClick={() => browser.enter(entry)}
                        >
                          {entry.name}
                        </button>
                      ) : (
                        <span dir="auto" className="truncate">{entry.name}</span>
                      )}
                      {entry.unsupported && (
                        <span className="ms-auto text-xs text-muted-foreground">
                          {t('common.error.cannotBeImported')}
                        </span>
                      )}
                      {entry.exportAs && (
                        <span className="ms-auto text-xs text-muted-foreground">
                          {t('common.label.willImportAsExportasext', { exportAsExt: entry.exportAs.ext })}
                        </span>
                      )}
                    </div>
                  ))}
                  {browser.entries.length === 0 && !browser.error && browser.rateLimitedSeconds === null && (
                    <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                      {t('common.description.thisFolderIsEmpty')}.
                    </p>
                  )}
                </>
              )}
            </div>

            {browser.cursor && (
              <Button variant="ghost" size="sm" onClick={() => browser.loadMore()}>
                {t('common.action.loadMore')}
              </Button>
            )}
          </>
        )}

        <DialogFooter className="items-center justify-between gap-3 sm:justify-between">
          <span className="text-xs text-muted-foreground">
            {t('common.label.selectioncountSelectedImportingIntoDestlabeldestfolderidthis', {
              selectionCount: String(browser.selection.length),
              destLabelDestFolderIdThis: destLabel ?? (destFolderId ? t('common.label.thisFolder') : t('common.label.workspaceRoot')),
            })}
          </span>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
            <Button
              disabled={browser.selection.length === 0 || starting || !workspaceId}
              onClick={() => void onImport()}
            >
              {starting ? t('common.action.starting') : t('common.action.import')}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
