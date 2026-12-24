import { useState, useEffect, useRef, useMemo, memo, type DragEvent, type ChangeEvent } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { api } from '@/api/client';
import { useWorkspace } from '@/stores/workspace';
import { usePermissions } from '@/hooks/use-permissions';
import { useUploads, uploadSummary } from '@/stores/uploads';
import { useShallow } from 'zustand/react/shallow';
import type { UploadItem } from '@/lib/upload-types';
import { setWorkspaceCap, retry, retryAllFailed, canRetry } from '@/lib/upload-runner';
import { uploadFromDrop, uploadFromPicker } from '@/lib/upload-drop';
import {
  getUserConcurrency, setUserConcurrency, MAX_USER_CONCURRENCY,
} from '@/lib/upload-concurrency';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Upload, Info, Check, AlertCircle, Loader2, Home, FolderOpen, Layers, RotateCw, Lock, ChevronRight, FilePlus, FolderUp } from 'lucide-react';
import { humanSize, folderIconSrc } from '@/lib/helpers';
import { etaSeconds, humanDuration } from '@/lib/import-rate';
import { toast } from '@/lib/toast';
import { useT } from '@/lib/i18n';
import { richText } from '@/lib/rich-text';
import { FolderPickerDialog } from '@/components/folder-picker-dialog';
import { buildUploadTree, visibleRows, type UploadFolderNode, type UploadLeaf } from '@/lib/upload-tree';

const FORMAT_BADGES = [
  'common.label.videoTitleCase', 'common.label.images', 'common.label.documents.documents',
  'upload.label.archives', 'upload.label.anyFormat',
] as const;

export default function UploadsPage() {
  const t = useT();
  const wsId = useWorkspace((s: { activeId: string }) => s.activeId);
  // The route is gated on access_upload; upload_files is the separate right to
  // actually put bytes in. A role with the page but not the right used to get
  // a dropzone whose every drop 403'd. Only a RESOLVED map hides it - the hook
  // fails open on purpose.
  const { can, isResolved } = usePermissions();
  const cannotUpload = isResolved && !can('upload_files');
  const [searchParams] = useSearchParams();
  const [folderId, setFolderId] = useState<string | null>(searchParams.get('folder'));
  const [folderName, setFolderName] = useState(searchParams.get('folder_name') || t('common.label.rootTopLevel'));
  // Set when the Files page sent us here from a group view. Groups are flat
  // collections rather than folders, so the file still lands in a folder; the
  // upload runner enrols it into the group once it completes.
  const groupId = searchParams.get('group');
  const [groupName, setGroupName] = useState('');
  const [dragging, setDragging] = useState(false);
  const [selectFolderOpen, setSelectFolderOpen] = useState(false);
  const [concurrency, setConcurrency] = useState(getUserConcurrency());
  const [wsMaxUploads, setWsMaxUploads] = useState<number>(0); // 0 = unlimited
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  // This workspace's queue, from the global store. useShallow keeps the
  // filtered array reference stable across renders (zustand v5 has no built-in
  // selector memoization, so returning a fresh array here would loop forever).
  const queue = useUploads(useShallow((s) => s.items.filter((i) => i.workspace_id === wsId)));

  // Turns the second hidden input into a folder picker. Set as an attribute
  // because React's input types have no webkitdirectory prop.
  useEffect(() => {
    const el = folderInputRef.current;
    if (!el) return;
    el.setAttribute('webkitdirectory', '');
    el.setAttribute('directory', '');
  }, []);

  // Load the workspace's concurrency cap. Nothing here asks about locations any
  // more: every file in a workspace lives in the workspace's own location.
  useEffect(() => {
    if (!wsId) return;
    (async () => {
      try {
        const wsRes = await api<{ ok: boolean; settings?: { max_concurrent_uploads: number } | null }>(`/api/workspaces/${wsId}`);
        const cap = wsRes.ok ? (wsRes.settings?.max_concurrent_uploads ?? 0) : 0;
        setWsMaxUploads(cap);
        setWorkspaceCap(cap);
        if (cap > 0 && getUserConcurrency() > cap) { setUserConcurrency(cap); setConcurrency(cap); }
      } catch { /* */ }
    })();
  }, [wsId]);

  // Resolve the group's display name so the header can say where files are going.
  useEffect(() => {
    if (!wsId || !groupId) { setGroupName(''); return; }
    (async () => {
      try {
        const data = await api<{ ok: boolean; groups?: { id: string; name: string }[] }>(`/api/groups?workspace_id=${wsId}`);
        if (data.ok) setGroupName(data.groups?.find((g) => g.id === groupId)?.name ?? '');
      } catch { /* header just falls back to "this group" */ }
    })();
  }, [wsId, groupId]);

  const uploadInput = () => ({
    workspace_id: wsId, folder_id: folderId, group_id: groupId,
  });

  const onConcurrencyChange = (n: number) => { setConcurrency(n); setUserConcurrency(n); };
  // Synchronous by necessity: uploadFromDrop reads dataTransfer.items - the only
  // way to see inside a dropped folder - and that list dies with this handler.
  const onDrop = (e: DragEvent) => {
    e.preventDefault(); setDragging(false);
    if (!wsId || !e.dataTransfer) return;
    void uploadFromDrop(e.dataTransfer, uploadInput());
  };
  // Files from the folder picker carry webkitRelativePath, so the same tree is
  // rebuilt server-side as for a drop.
  const onFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (wsId && e.target.files?.length) void uploadFromPicker(e.target.files, uploadInput());
    e.target.value = '';
  };

  const totalBytes = queue.reduce((s, e) => s + e.fileSize, 0);
  const doneCount = queue.filter((e) => e.status === 'complete').length;
  const failedCount = queue.filter((e) => e.status === 'error').length;

  return (
    <div className="p-6 overflow-y-auto">
      <div className="mb-6">
        <h1 className="text-xl font-bold tracking-tight">{t('common.heading.uploadFiles')}</h1>
        <p className="text-sm text-muted-foreground mt-1 break-words">
          {folderId
            ? richText(t('upload.description.uploadingToSelectedFolderNameEncryptedInTransit'), {
                selectedFolderName: <span className="font-semibold text-foreground">{folderName}</span>,
              })
            : groupId
              ? richText(t('upload.description.uploadingToGroupnamethisgroupFilesLandAtTheTopLevelAnd'), {
                groupNameThisGroup: <span className="font-semibold text-foreground">{groupName || t('upload.label.thisGroup')}</span>,
              })
              : t('upload.description.filesAreEndToEndEncryptedInTransitAndStoredInThisWorkspaceS')}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_300px] gap-5 items-start">
        <div className="space-y-4">
          {cannotUpload ? (
            <Card className="gap-3 py-12 text-center text-sm text-muted-foreground">
              <Lock className="size-5 mx-auto opacity-60" />
              <p>{t('upload.error.yourRoleCanTUploadFiles')}</p>
              <p className="text-xs">{t('upload.description.askAWorkspaceOwnerOrAdminIfYouNeedToAdd')}</p>
            </Card>
          ) : (
          <>
          {/* The pickers sit OUTSIDE the dropzone. A hidden input's click
              bubbles, and inside the zone "pick a folder" also fired the zone's
              own click - the plain file picker - so a folder arrived flat. */}
          <input ref={fileInputRef} type="file" multiple hidden onChange={onFileChange} data-testid="upload-files-input" />
          {/* webkitdirectory is set on the element rather than written as a JSX
              prop: React types do not carry it, and setAttribute works the same
              in every engine that supports folder picking. */}
          <input ref={folderInputRef} type="file" multiple hidden onChange={onFileChange} data-testid="upload-folder-input" />
          {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- the drop zone's click is a mouse shortcut; Select files and Select folder inside are the keyboard controls */}
          <div
            className={`border-2 border-dashed rounded-xl bg-card p-12 text-center cursor-pointer transition-colors ${dragging ? 'border-green-500 bg-green-50/50 dark:bg-green-950/20' : 'border-border hover:border-muted-foreground/30'}`}
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
          >
            <Upload className="size-10 text-muted-foreground mx-auto mb-4" />
            <p className="font-semibold text-sm mb-1">{t('common.label.dropFilesOrFoldersHereToUpload')}</p>
            <p className="text-xs text-muted-foreground mb-4">
              {t('upload.description.foldersKeepTheirSubfoldersNoFileSizeLimitOnPro')}
            </p>
            <div className="flex gap-2 justify-center mb-4">
              <Button type="button" variant="outline" size="sm" className="h-8 text-xs gap-1.5" onClick={(e) => { e.stopPropagation(); fileInputRef.current?.click(); }}>
                <FilePlus className="size-3.5" /> {t('upload.action.selectFiles')}
              </Button>
              <Button type="button" variant="outline" size="sm" className="h-8 text-xs gap-1.5" onClick={(e) => { e.stopPropagation(); folderInputRef.current?.click(); }}>
                <FolderUp className="size-3.5" /> {t('upload.action.selectFolder')}
              </Button>
            </div>
            <div className="flex gap-2 justify-center flex-wrap">
              {FORMAT_BADGES.map((key) => <Badge key={key} variant="secondary" className="text-[10px]">{t(key)}</Badge>)}
            </div>
          </div>
          </>
          )}

          {queue.length > 0 && (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <div>
                  <CardTitle className="text-sm font-semibold">{t('upload.heading.uploadQueue')}</CardTitle>
                  <p className="text-xs text-muted-foreground mt-0.5">{t('upload.description.queuecountFileQueuelengthSelectTrueSOtherTotalbytesTotal', {
                    queueCount: queue.length, queueLength: queue.length !== 1 ? 'true' : 'false',
                    totalBytes: humanSize(totalBytes), doneCount,
                  })}</p>
                </div>
                <div className="flex items-center gap-1.5">
                  {failedCount > 0 && (
                    <Button variant="outline" size="sm" className="h-7 text-xs gap-1" onClick={() => retryAllFailed()}>
                      <RotateCw className="size-3" /> {t('common.tooltip.retryAllFailed')}
                    </Button>
                  )}
                  <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => useUploads.getState().clearFinished()}>{t('upload.action.clearDone')}</Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-0">
                <QueueStats queue={queue} />
                <QueueTree queue={queue} />
              </CardContent>
            </Card>
          )}
        </div>

        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm font-semibold">{t('upload.heading.uploadOptions')}</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div>
              <p className="text-xs font-medium text-muted-foreground mb-2 flex items-center gap-1"><FolderOpen className="size-3" /> {t('common.label.folder')}</p>
              <button className="w-full flex items-center gap-2 px-3 py-2 rounded-lg border bg-muted/50 text-xs hover:bg-muted transition-colors text-start" onClick={() => setSelectFolderOpen(true)}>
                {folderId
                  ? <img src={folderIconSrc(0)} alt="" className="size-3.5 shrink-0" />
                  : <Home className="size-3.5 text-muted-foreground shrink-0" />}
                <span className="flex-1 truncate">{folderName}</span>
              </button>
            </div>
            <div className="border-t" />
            <div>
              <p className="text-xs font-medium text-muted-foreground mb-2 flex items-center gap-1"><Layers className="size-3" /> {t('upload.label.simultaneousUploads')}</p>
              <div className="flex items-center gap-1.5">
                {Array.from({ length: MAX_USER_CONCURRENCY }, (_, i) => i + 1)
                  .filter((n) => wsMaxUploads <= 0 || n <= wsMaxUploads)
                  .map((n) => (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={concurrency === n}
                      className={`w-8 h-8 rounded-lg border text-xs font-medium transition-colors ${concurrency === n ? 'border-(--brand-text) bg-green-50 dark:bg-green-950/30' : 'hover:bg-muted/50'}`}
                      onClick={() => onConcurrencyChange(n)}
                    >{n}</button>
                  ))}
              </div>
              <p className="text-[11px] text-muted-foreground mt-1.5">
                {wsMaxUploads > 0
                  ? t('upload.description.yourWorkspaceAllowsUpToWsmaxuploadsAtATime', { wsMaxUploads })
                  : t('upload.description.uploadUpToConcurrencyPluralOneFileOtherFiles', { concurrency })}
              </p>
            </div>
            <div className="border-t" />
            <div className="space-y-1.5">
              <p className="text-[11px] text-muted-foreground flex items-center gap-1.5"><Info className="size-3" /> {t('upload.label.noEgressFeesEver.noEgressFeesEver')}</p>
              <p className="text-[11px] text-muted-foreground flex items-center gap-1.5"><Info className="size-3" /> {t('common.description.encryptedInTransitWithTLS13')}</p>
            </div>
          </CardContent>
        </Card>
      </div>

      {selectFolderOpen && (
        <FolderPickerDialog
          open
          onClose={() => setSelectFolderOpen(false)}
          workspaceId={wsId}
          selectedId={folderId}
          selectedName={folderName}
          onSelect={(id, name) => { setFolderId(id); setFolderName(name); setSelectFolderOpen(false); toast.success(t('upload.feedback.uploadingHere'), t('upload.feedback.newFilesWillGoToName', { name })); }}
        />
      )}
    </div>
  );
}

/**
 * Past this many rows only the top-level folders start open: a 2,000-file drop
 * expanded in full is the flat list this view exists to replace.
 */
const OPEN_ALL_LIMIT = 50;
const INDENT = 18;

const LEAF_STATE: Record<UploadItem['status'], UploadLeaf['state']> = {
  queued: 'pending', interrupted: 'pending', canceled: 'pending',
  uploading: 'active', complete: 'done', error: 'error',
};

const toLeaf = (item: UploadItem): UploadLeaf => ({
  path: item.relativePath ?? '',
  size: item.fileSize,
  bytesDone: item.bytesUploaded,
  state: LEAF_STATE[item.status],
});

/**
 * Combined progress across this workspace's active uploads: bytes sent, the
 * summed live speed and the time left at that speed. Cloud import already
 * showed this; the Upload page only had per-file percentages.
 */
export function QueueStats({ queue }: { queue: UploadItem[] }) {
  const t = useT();
  const summary = uploadSummary(queue);
  if (!summary.anyActive) return null;
  const speed = summary.activeSpeedBps;
  const hasRate = speed > 0;
  const eta = etaSeconds(hasRate ? speed : null, summary.activeTotalBytes, summary.activeUploadedBytes);
  // Same string as the cloud import card. Template-only tidy: some languages
  // leave a doubled or trailing space around an empty branch.
  const line = t('common.description.jobcompletedBytesOfJobtotalBytesHasrateHaseta', {
    jobCompleted_bytes: humanSize(summary.activeUploadedBytes),
    jobTotal_bytes: humanSize(summary.activeTotalBytes),
    hasRate: hasRate ? 'true' : 'false',
    rateBytesPerSec: hasRate ? humanSize(speed) : '',
    hasEta: eta !== null ? 'true' : 'false',
    rateEtaDuration: eta !== null ? humanDuration(eta) : '',
  }).replace(/ {2,}/g, ' ').trim();
  return (
    <div className="pb-3 mb-1 border-b">
      <Progress
        label={t('common.label.uploads')}
        value={summary.overallPct}
        className="**:data-[slot=progress-indicator]:bg-green-500 **:data-[slot=progress-indicator]:duration-300"
      />
      <p className="mt-1.5 text-[11px] text-muted-foreground tabular-nums" data-testid="upload-queue-stats">{line}</p>
    </div>
  );
}

/** The queue grouped under the folders it was uploaded from. */
function QueueTree({ queue }: { queue: UploadItem[] }) {
  const t = useT();
  const tree = useMemo(() => buildUploadTree(queue, toLeaf), [queue]);
  // Only what the user toggled is stored; everything else follows the default,
  // so folders arriving later in a long upload pick up the right state.
  const [toggled, setToggled] = useState<Map<string, boolean>>(new Map());
  const openAll = useMemo(() => visibleRows(tree, () => true).length <= OPEN_ALL_LIMIT, [tree]);
  const isOpen = (f: UploadFolderNode<UploadItem>) =>
    toggled.get(f.path) ?? (openAll || !f.path.includes('/'));
  const toggle = (f: UploadFolderNode<UploadItem>) =>
    setToggled((prev) => new Map(prev).set(f.path, !isOpen(f)));

  // A flat list with levels, not a tree: the rows hold buttons (open,
  // retry, view file), which a treeitem cannot, and Tab already reaches
  // every one of them. Each folder's toggle carries aria-expanded.
  return (
    <div role="list" aria-label={t('upload.accessibility.uploadQueue')}>
      {visibleRows(tree, isOpen).map(({ node, depth }) =>
        node.kind === 'folder' ? (
          <QueueFolderRow key={`d:${node.path}`} folder={node} depth={depth} open={isOpen(node)} onToggle={() => toggle(node)} />
        ) : (
          // A file sits under its folder's name, past where the chevron would be.
          <div key={node.item.id} role="listitem" aria-level={depth + 1} style={{ paddingInlineStart: depth > 0 ? depth * INDENT + 22 : 0 }}>
            <QueueRow item={node.item} />
          </div>
        ),
      )}
    </div>
  );
}

function QueueFolderRow({ folder, depth, open, onToggle }: {
  folder: UploadFolderNode<UploadItem>;
  depth: number;
  open: boolean;
  onToggle: () => void;
}) {
  const t = useT();
  const pct = folder.totalBytes > 0 ? Math.round((folder.doneBytes / folder.totalBytes) * 100) : 0;
  const finished = folder.doneCount === folder.fileCount;
  const retryable = folder.items.filter((i) => i.status === 'error' && canRetry(i.id));
  const folderSummary = (
    <>
      {t('upload.action.folderdonecountFolderfilecountFilesFoldertotalbytes', {
        doneCount: folder.doneCount, fileCount: folder.fileCount, totalBytes: humanSize(folder.totalBytes),
      })}
      {folder.errorCount > 0 && (
        <span className="text-destructive">{' \u00b7 '}{t('common.error.failedcountFailed', { count: folder.errorCount })}</span>
      )}
    </>
  );
  return (
    <div
      role="listitem"
      aria-level={depth + 1}
      className="flex items-center gap-2 py-2.5 border-b last:border-b-0"
      style={{ paddingInlineStart: depth * INDENT }}
    >
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex items-center gap-2 flex-1 min-w-0 text-start">
        <ChevronRight className={`size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 ${open ? 'rotate-90' : 'rtl:rotate-180'}`} />
        <img src={folderIconSrc(folder.fileCount)} alt="" className="size-5 shrink-0" />
        <span className="flex-1 min-w-0">
          <span className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold truncate">{folder.name}</span>
            <span className="text-[11px] text-muted-foreground shrink-0">
              {folderSummary}
            </span>
          </span>
          {!finished && (
            <Progress
              label={folder.name}
              value={pct}
              className="mt-1.5 h-1 **:data-[slot=progress-indicator]:bg-(--bar-color) **:data-[slot=progress-indicator]:duration-300"
              style={{ '--bar-color': folder.errorCount > 0 && folder.activeCount === 0 ? '#ef4444' : '#22c55e' } as React.CSSProperties}
            />
          )}
        </span>
      </button>
      {retryable.length > 0 && (
        <Button variant="outline" size="sm" className="h-7 text-xs gap-1 shrink-0" onClick={() => retryable.forEach((i) => retry(i.id))}>
          <RotateCw className="size-3" /> {t('upload.action.retryFailed')}
        </Button>
      )}
      {finished && (
        <div className="w-5 h-5 shrink-0 rounded-full bg-green-100 dark:bg-green-950 flex items-center justify-center"><Check className="size-3 text-(--brand-text)" /></div>
      )}
    </div>
  );
}

export const QueueRow = memo(function QueueRow({ item }: { item: UploadItem }) {
  const t = useT();
  const ext = item.fileName.includes('.') ? item.fileName.split('.').pop()!.toUpperCase() : t('common.label.fileBadge');
  const navigate = useNavigate();

  // A finished upload used to say "Done" and stop there - the file was in the
  // workspace but there was no way to get to it from here. Deep-link to it on
  // the Files page (which scrolls to and highlights `?file=`), and offer the
  // containing folder separately for "where did that land?".
  const openFile = () => {
    if (!item.fileId) { navigate('/files'); return; }
    navigate(`/files?file=${item.fileId}${item.folder_id ? `&folder=${item.folder_id}` : ''}`);
  };
  const openFolder = () => navigate(item.folder_id ? `/files?folder=${item.folder_id}` : '/files');

  return (
    <div className="flex items-center gap-3 py-3 border-b last:border-b-0">
      <div className="w-9 h-9 rounded-lg shrink-0 flex items-center justify-center text-[9px] font-bold tracking-wider text-muted-foreground bg-muted">
        {ext}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-1">
          <p className="text-xs font-medium truncate">{item.fileName}</p>
          {item.status === 'error' && (() => {
            // The bytes live in memory only, so a row that outlived a reload
            // has nothing to send. Saying so beats a button that does nothing.
            const retryable = canRetry(item.id);
            return (
              <button
                type="button"
                onClick={() => retry(item.id)}
                disabled={!retryable}
                title={retryable ? t('upload.action.tryThisUploadAgain') : t('common.action.addTheFileAgainToUploadItThisTabNo')}
                className="shrink-0 inline-flex items-center gap-1 text-[11px] font-medium text-foreground hover:underline disabled:opacity-50 disabled:no-underline disabled:cursor-not-allowed"
              >
                <RotateCw className="size-3" /> {t('common.retry')}
              </button>
            );
          })()}
          {item.status === 'complete' && (
            <span className="flex items-center gap-2 shrink-0">
              <button type="button" onClick={openFile} className="text-[11px] font-medium text-(--brand-text) hover:underline">
                {t('common.action.viewFile')}
              </button>
              <span className="text-[11px] text-muted-foreground/40">·</span>
              <button type="button" onClick={openFolder} className="text-[11px] font-medium text-muted-foreground hover:text-foreground hover:underline">
                {t('upload.action.goToLocation')}
              </button>
            </span>
          )}
        </div>
        {/* A failed row names its reason: "Error" alone left the user guessing
            whether to retry, rename, or give up. */}
        {item.status === 'error' && item.error && (
          <p className="text-[11px] text-destructive truncate mb-1" title={item.error}>{item.error}</p>
        )}
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-muted-foreground">{humanSize(item.fileSize)}</span>
          <Progress
            label={item.fileName}
            value={item.status === 'error' ? 0 : item.progress}
            className="flex-1 **:data-[slot=progress-indicator]:bg-(--bar-color) **:data-[slot=progress-indicator]:duration-300"
            style={{ '--bar-color': item.status === 'error' ? '#ef4444' : '#22c55e' } as React.CSSProperties}
          />
          {item.status === 'uploading' && item.speedBps != null && item.speedBps > 0 && (
            <span className="text-[11px] text-muted-foreground tabular-nums shrink-0">{t('common.label.bpsS', { bps: humanSize(item.speedBps) })}</span>
          )}
          <span className={`text-[11px] font-medium min-w-7 text-end tabular-nums ${item.status === 'error' ? 'text-destructive' : item.status === 'complete' ? 'text-(--brand-text)' : 'text-muted-foreground'}`}>
            {item.status === 'complete' ? t('common.label.done') : item.status === 'error' ? t('common.status.error') : item.status === 'uploading' ? `${item.progress}%` : '-'}
          </span>
        </div>
      </div>
      <div className="shrink-0">
        {item.status === 'complete' && <div className="w-5 h-5 rounded-full bg-green-100 dark:bg-green-950 flex items-center justify-center"><Check className="size-3 text-(--brand-text)" /></div>}
        {item.status === 'error' && <div className="w-5 h-5 rounded-full bg-red-100 dark:bg-red-950 flex items-center justify-center"><AlertCircle className="size-3 text-red-500" /></div>}
        {item.status === 'uploading' && <Loader2 className="size-5 text-(--brand-text) animate-spin" />}
        {(item.status === 'queued' || item.status === 'interrupted' || item.status === 'canceled') && <div className="w-5 h-5 rounded-full bg-muted flex items-center justify-center"><div className="w-2 h-2 rounded-full bg-muted-foreground/30" /></div>}
      </div>
    </div>
  );
});

