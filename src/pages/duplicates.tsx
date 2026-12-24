import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CopyX, Folder, Loader2, Trash2 } from 'lucide-react';
import { apiErrorMessage } from '@/api/client';
import { useWorkspace } from '@/stores/workspace';
import { toast } from '@/lib/toast';
import { useT } from '@/lib/i18n';
import { humanSize, timeAgo, fileIconSrc } from '@/lib/helpers';
import { formatBytes } from '@/lib/billing/cart-math';
import { FILES_QUERY_ROOT } from '@/lib/files-request';
import { leftBehind, moveFilesToTrash } from '@/lib/batch-trash';
import {
  allButNewest, deletionPlan, duplicatesQueryKey, fetchDuplicates,
  fullySelectedGroups, selectedBytes, selectedIds, type DuplicatesResponse,
} from '@/lib/duplicates';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { SelectCheckbox } from '@/components/select-checkbox';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog';

/** Poll while the scanner is still draining this workspace's candidates. */
const SCAN_POLL_MS = 15_000;
/** Long enough for a slow link, short enough that nobody waits on a dead one. */
const CHECK_TIMEOUT_MS = 15_000;
/** Nobody reads a question in less. A click that comes sooner was meant for the one before it. */
const READ_MS = 500;

export default function DuplicatesPage() {
  const t = useT();
  const wsId = useWorkspace((s: { activeId: string }) => s.activeId);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const query = useQuery({
    queryKey: duplicatesQueryKey(wsId),
    // Only the first load is the person's doing; the scan poll is background.
    queryFn: () => fetchDuplicates(wsId, queryClient.getQueryData(duplicatesQueryKey(wsId)) !== undefined),
    enabled: !!wsId,
    refetchInterval: (q) =>
      ((q.state.data as DuplicatesResponse | undefined)?.scanning.pending ?? 0) > 0
        ? SCAN_POLL_MS
        : false,
  });

  const data = query.data;
  const groups = data?.groups ?? [];
  const pending = data?.scanning.pending ?? 0;
  const live = selectedIds(groups, selected);
  const fullGroups = fullySelectedGroups(groups, selected);
  const bytesSelected = selectedBytes(groups, selected);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const plan = deletionPlan(groups, selected);
  // What the open question asks, and since when if it took the place of another
  // one: the list can change under it, and the check in runDelete can ask again.
  const question = useRef({ plan, since: -Infinity });
  useLayoutEffect(() => {
    if (confirming && question.current.plan !== plan) question.current = { plan, since: performance.now() };
  }, [confirming, plan]);
  const tooSoon = () => performance.now() - question.current.since < READ_MS;
  const dismiss = () => { if (!tooSoon()) setConfirming(false); };

  const onPage = useRef(true);
  useEffect(() => {
    onPage.current = true;
    return () => { onPage.current = false; };
  }, []);

  const askDelete = () => {
    question.current = { plan, since: -Infinity };
    setConfirming(true);
    // This tab may have been open for hours: bring the question up to date.
    void query.refetch();
  };

  // Nothing the question was about is left: it closes, and says why.
  const nothingLeft = confirming && live.length === 0;
  useEffect(() => {
    if (!nothingLeft) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the list changed under the open question
    setConfirming(false);
    toast.error(t('common.error.deleteFailed'), t('duplicates.error.theSelectedFilesCouldNotBeMovedToTrash'));
  }, [nothingLeft, t]);

  /**
   * The list as the server has it now, on the page as well; null when it does
   * not come in time. Asked of the API directly: a refetch of the query waits
   * while the browser is offline, and the files would go to the trash whenever
   * the connection came back.
   */
  const readList = async () => {
    await queryClient.cancelQueries({ queryKey: duplicatesQueryKey(wsId) });
    const request = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => { resolve(null); request.abort(); }, CHECK_TIMEOUT_MS);
    });
    const fresh = await Promise.race([fetchDuplicates(wsId, true, request.signal), late]).finally(() => clearTimeout(timer));
    if (!fresh) return null;
    queryClient.setQueryData(duplicatesQueryKey(wsId), fresh);
    return fresh.groups;
  };

  const runDelete = async () => {
    if (tooSoon()) return;
    setConfirming(false);
    setDeleting(true);
    try {
      const now = await readList();
      if (!now) {
        toast.error(t('common.error.deleteFailed'), t('common.error.canTReachTheServerCheckYourConnectionAnd'));
      } else if (deletionPlan(now, selected) !== plan) {
        // Another device or a colleague may have trashed the copy that was to
        // stay. Then the answer was given to another question: send nothing and
        // ask again, with "every copy" where it is true now. Whoever has left
        // the page cannot be asked, but hears that nothing was moved.
        if (onPage.current) setConfirming(true);
        else toast.error(t('common.error.deleteFailed'), t('duplicates.error.theSelectedFilesCouldNotBeMovedToTrash'));
      } else {
        const outcome = await moveFilesToTrash(wsId, live);
        if (outcome.moved === live.length) {
          toast.success(t('duplicates.feedback.movedToTrash'), t('duplicates.feedback.countPluralOneFileOtherFilesMovedToTrash', { count: live.length }));
        } else {
          toast.error(...leftBehind(outcome, live.length, t('duplicates.error.theSelectedFilesCouldNotBeMovedToTrash')));
        }
        // After a failed request the selection stays, so it can be sent again.
        if (!outcome.error) setSelected(new Set());
        // Refresh both this page and the files listing (soft-deletes change
        // both); after a partial answer it shows what actually happened.
        queryClient.invalidateQueries({ queryKey: duplicatesQueryKey(wsId) });
        queryClient.invalidateQueries({ queryKey: [FILES_QUERY_ROOT, wsId] });
      }
    } catch (err) {
      toast.error(t('common.error.deleteFailed'), apiErrorMessage(err, t('duplicates.error.theSelectedFilesCouldNotBeMovedToTrash')));
    }
    setDeleting(false);
  };

  return (
    <div className="p-4 md:p-6 max-w-5xl mx-auto space-y-4">
      <h1 className="sr-only">{t('common.heading.duplicates')}</h1>
      {/* Header: totals + scanning chip + actions */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-sm text-muted-foreground">
          {data && data.total_groups > 0 && (
            <span>
              {t('duplicates.description.datatotalGroupsPluralOneDuplicateGroupOtherDuplicateGroups', {
                dataTotal_groups: data.total_groups, dataTotal_wasted_bytes: formatBytes(data.total_wasted_bytes),
              })}
            </span>
          )}
        </div>
        {pending > 0 && (
          <div className="rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground flex items-center gap-1.5">
            <Loader2 className="size-3 animate-spin" />
            {t('duplicates.description.pendingPluralOneFileOtherFilesStillBeingScanned', { pending })}
          </div>
        )}
        <div className="flex-1" />
        {groups.length > 0 && (
          <Button
            variant="outline" size="sm" className="h-7 text-xs"
            onClick={() => setSelected(new Set(allButNewest(groups)))}
          >
            {t('duplicates.action.selectAllButNewest')}
          </Button>
        )}
        {live.length > 0 && (
          <>
            <Button
              variant="outline" size="sm" className="h-7 text-xs"
              onClick={() => setSelected(new Set())}
            >
              {t('common.action.clear')}
            </Button>
            <Button
              variant="outline" size="sm"
              className="h-7 text-xs text-destructive border-destructive/30"
              disabled={deleting}
              onClick={askDelete}
            >
              {deleting
                ? <Loader2 className="size-3 me-1 animate-spin" />
                : <Trash2 className="size-3 me-1" />}
              {t('duplicates.action.moveSelectedsizeToTrash', { selectedSize: live.length })}
            </Button>
          </>
        )}
      </div>

      {/* Body */}
      {query.isLoading && (
        <div className="flex items-center justify-center py-24">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      )}
      {query.isError && (
        <ErrorState
          icon={CopyX}
          cards="files"
          title={t('duplicates.error.duplicatesCouldNotBeLoaded')}
          description={apiErrorMessage(query.error, t('common.error.somethingWentWrongPleaseTryAgain'))}
          onRetry={() => { void query.refetch(); }}
        />
      )}
      {data && groups.length === 0 && (
        pending > 0 ? (
          <EmptyState
            icon={CopyX}
            title={t('duplicates.tooltip.scanningYourFiles')}
            description={t('duplicates.description.weAreComparingYourFilesToFindExactDuplicatesResultsAppear')}
          />
        ) : (
          <EmptyState
            icon={CopyX}
            title={t('duplicates.tooltip.noDuplicatesFound')}
            description={t('duplicates.description.everyFileInThisWorkspaceIsUniqueNewUploadsAreChecked')}
          />
        )
      )}

      {groups.map((g) => (
        <Card key={g.content_hash} className="p-3 gap-0">
          <div className="flex items-center gap-2 mb-2">
            <img src={fileIconSrc(g.files[0].name)} alt="" className="w-6 h-6 shrink-0" />
            <span className="text-sm font-medium">{t('duplicates.label.gcountIdenticalCopies', { gCount: g.count })}</span>
            <span className="text-xs text-muted-foreground">
              {t('duplicates.label.gsizeBytesEachGwastedBytesReclaimable', { gSize_bytes: humanSize(g.size_bytes), gWasted_bytes: humanSize(g.wasted_bytes) })}
            </span>
            <div className="flex-1" />
            <button
              className="text-xs text-muted-foreground hover:text-foreground transition-colors shrink-0"
              onClick={() =>
                setSelected((prev) => {
                  const next = new Set(prev);
                  for (const f of g.files.slice(1)) next.add(f.id);
                  return next;
                })
              }
            >
              {t('duplicates.action.selectAllButNewest')}
            </button>
          </div>
          <div className="divide-y">
            {g.files.map((f, i) => (
              <div key={f.id} className="flex items-center gap-2.5 py-1.5 text-sm">
                <SelectCheckbox
                  checked={selected.has(f.id)}
                  onCheckedChange={() => toggle(f.id)}
                  className="size-4"
                />
                <span className="truncate flex-1 min-w-0">
                  {f.name}
                  {i === 0 && <span className="ms-2 text-xs text-muted-foreground">{t('duplicates.label.newest')}</span>}
                </span>
                <button
                  className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors shrink-0"
                  onClick={() => navigate(`/files${f.folder_id ? `?folder=${f.folder_id}` : ''}`)}
                  title={t('duplicates.action.openContainingFolder')}
                >
                  <Folder className="size-3" />
                  <span className="truncate max-w-40">{f.folder_path ?? t('common.label.files.files')}</span>
                </button>
                <span className="text-xs text-muted-foreground shrink-0 w-24 text-end" title={f.uploader_name ?? undefined}>
                  {timeAgo(f.created_at)}
                </span>
              </div>
            ))}
          </div>
        </Card>
      ))}

      {data && data.total_groups > groups.length && (
        <p className="text-xs text-muted-foreground text-center">
          {t('duplicates.description.showingTheGroupscountLargestGroupsOfDatatotalGroupsCleanTheseUpAnd', { groupsCount: groups.length, dataTotal_groups: data.total_groups })}
        </p>
      )}

      {/* Confirm dialog */}
      <Dialog open={confirming} onOpenChange={(open) => { if (!open && !deleting) dismiss(); }}>
        <DialogContent className="max-w-sm" showCloseButton={!deleting}>
          <DialogHeader>
            <DialogTitle>{t('duplicates.heading.moveSelectedsizePluralOneFileOtherFilesToTrash', { selectedSize: live.length })}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2 text-sm text-muted-foreground">
            <p>{t('duplicates.description.thisFreesBytesselectedFilesGoToTheTrashAndCanBe', { bytesSelected: formatBytes(bytesSelected) })}</p>
            {fullGroups > 0 && (
              <p className="text-destructive">
                {t('duplicates.description.inFullgroupsPluralOneGroupOtherGroupsYouSelected', { fullGroups })}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={dismiss} disabled={deleting}>{t('common.cancel')}</Button>
            <Button variant="destructive" onClick={runDelete} disabled={deleting}>
              {deleting && <Loader2 className="size-4 animate-spin me-1.5" />}
              {t('common.action.moveToTrash')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
