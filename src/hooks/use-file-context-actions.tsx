/**
 * The Files right-click menu for a surface outside the Files page: Album's
 * Photos and Archive feeds, an album, a Places trip. Same items
 * (fileMenuItems), same requests and the same dialogs (components/
 * file-actions and the shared Share, Lock, Hide, Info and folder-picker
 * modals); this hook only holds the state Files keeps on the page itself.
 *
 * Like Files, the menu acts on the file it was opened on. A surface adds its
 * own items (Add to album, Archive, Remove from album) through `extraItems`,
 * which land in a group above Delete. After anything that changes what a
 * listing shows, the library, album and files caches of the workspace are
 * invalidated so every tile catches up.
 */
import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ContextMenu, type ContextMenuItem, type ContextMenuPosition } from '@/components/context-menu';
import {
  fileMenuItems, renameItem, copyFile, moveItem, trashFile, loadGroups, uploadNewVersion,
  RenameDialog, DeleteItemDialog, AddToGroupDialog, VersionUploadInput, type FileDeleteTarget, type GroupRef,
} from '@/components/file-actions';
import { ShareModal, type ShareTarget } from '@/components/share-modal';
import { LockModal, type LockTarget } from '@/components/lock-modal';
import { HideModal } from '@/components/hide-modal';
import { FileInfoDialog, type InfoTarget } from '@/components/file-info-dialog';
import { FolderPickerDialog } from '@/components/folder-picker-dialog';
import { ReportDialog } from '@/components/moderation/report-dialog';
import type { ReportTarget } from '@/lib/moderation';
import { API_BASE, apiErrorMessage } from '@/api/client';
import { useFavouriteFiles } from '@/hooks/use-favourite-files';
import { usePermissions } from '@/hooks/use-permissions';
import { ALBUMS_QUERY_ROOT } from '@/hooks/use-albums';
import { FILES_QUERY_ROOT } from '@/lib/files-request';
import { LIBRARY_QUERY_ROOT, type LibraryItem } from '@/lib/library-request';
import { isLiveStill, liveTwinOf } from '@/lib/live-photos';
import { menuPoint } from '@/lib/menu-point';
import { textEditorHref, type TextEditorState } from '@/lib/text-edit';
import { useDir, useLocale, useT } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { useWorkspace } from '@/stores/workspace';

export interface FileContextActionsOptions {
  /** The rows on screen: a Live Photo still's twin is found here for delete, copy and move. */
  files: LibraryItem[];
  /** The listing's can_lock / can_hide, as Files uses them. */
  canLock?: boolean;
  canHide?: boolean;
  /** View and Version history: the surface's own viewer. */
  onView: (file: LibraryItem) => void;
  /** A file left this surface for good (deleted): drop it at once while the caches refetch. */
  onGone?: (ids: string[]) => void;
  /** The surface's own items for the file the menu is on. */
  extraItems?: (file: LibraryItem) => ContextMenuItem[];
}

export function useFileContextActions({ files, canLock = false, canHide = false, onView, onGone, extraItems }: FileContextActionsOptions) {
  const t = useT();
  const { locale } = useLocale();
  const dir = useDir();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const wsId = useWorkspace((s) => s.activeId);
  const { can, userId } = usePermissions();
  const favourites = useFavouriteFiles();

  const [ctxPos, setCtxPos] = useState<ContextMenuPosition | null>(null);
  const [ctxFile, setCtxFile] = useState<LibraryItem | null>(null);
  const [shareTarget, setShareTarget] = useState<{ target: ShareTarget; name: string } | null>(null);
  const [lockTarget, setLockTarget] = useState<LockTarget | null>(null);
  const [hideTarget, setHideTarget] = useState<{ id: string; name: string; type: 'file' | 'folder' } | null>(null);
  const [infoTarget, setInfoTarget] = useState<InfoTarget | null>(null);
  const [renameTarget, setRenameTarget] = useState<{ id: string; type: 'file' } | null>(null);
  const [renameName, setRenameName] = useState('');
  const [moveTarget, setMoveTarget] = useState<{ id: string; type: 'file' } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FileDeleteTarget | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [groupTarget, setGroupTarget] = useState<{ id: string; name: string; type: 'file' } | null>(null);
  const [groups, setGroups] = useState<GroupRef[]>([]);
  const [versionTarget, setVersionTarget] = useState<string | null>(null);
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);
  const versionInput = useRef<HTMLInputElement | null>(null);

  const refresh = useCallback(() => {
    void qc.invalidateQueries({ queryKey: [LIBRARY_QUERY_ROOT, wsId] });
    void qc.invalidateQueries({ queryKey: [ALBUMS_QUERY_ROOT, wsId] });
    void qc.invalidateQueries({ queryKey: [FILES_QUERY_ROOT, wsId] });
  }, [qc, wsId]);

  useEffect(() => { if (versionTarget) versionInput.current?.click(); }, [versionTarget]);

  // Files' rule: delete_any_file covers everything, delete_own_files only what this member uploaded.
  const canDeleteFile = (f: LibraryItem) => can('delete_any_file') || (can('delete_own_files') && f.uploaded_by === userId);

  const onContextMenu = useCallback((e: ReactMouseEvent, file: LibraryItem) => {
    e.preventDefault(); e.stopPropagation();
    setCtxPos(menuPoint(e, dir));
    setCtxFile(file);
  }, [dir]);

  const items = (f: LibraryItem): ContextMenuItem[] => fileMenuItems(f, {
    t, can, canLock, canHide, canDelete: canDeleteFile(f), isFavourite: favourites.ids.has(f.id),
    onView: () => onView(f),
    onOpenTextEditor: () => { const state: TextEditorState = { back: true }; navigate(textEditorHref(f.id), { state }); },
    onDownload: () => { window.open(`${API_BASE}/api/files/${f.id}/download`, '_blank'); },
    onShare: () => setShareTarget({ target: { kind: 'file', fileIds: [f.id] }, name: f.name }),
    onComments: () => navigate(`/comments?file_id=${f.id}&workspace_id=${wsId}&name=${encodeURIComponent(f.name)}`),
    onToggleFavourite: () => { favourites.toggle(f.id).catch(() => toast.error(t('common.error.somethingWentWrong'), t('files.error.couldNotUpdateFavourites'))); },
    onInfo: () => setInfoTarget({ type: 'file', item: f }),
    onRename: () => { setRenameTarget({ id: f.id, type: 'file' }); setRenameName(f.name); },
    onCopy: () => { void copyFile(f.id, f.folder_id ?? null, files, t).then((changed) => { if (changed) refresh(); }); },
    onMove: () => setMoveTarget({ id: f.id, type: 'file' }),
    onAddToGroup: () => { void loadGroups(wsId, t).then((g) => { if (g) { setGroups(g); setGroupTarget({ id: f.id, name: f.name, type: 'file' }); } }); },
    onUploadVersion: () => setVersionTarget(f.id),
    onVersionHistory: () => onView(f),
    onLock: () => setLockTarget({ id: f.id, name: f.name, type: 'file', size_bytes: f.size_bytes, extension: f.extension, lock_mode: f.lock_mode }),
    onHide: () => setHideTarget({ id: f.id, name: f.name, type: 'file' }),
    onDelete: () => setDeleteTarget({
      id: f.id, name: f.name, type: 'file', permanent: false,
      twin: isLiveStill(f) ? { id: f.live_video_id!, name: liveTwinOf(files, f)?.name ?? t('files.label.itsLivePhotoVideo') } : null,
      withTwin: true,
    }),
    // Report (Guideline 1.2): what another member uploaded, never your own.
    onReport: userId && f.uploaded_by !== userId
      ? () => setReportTarget({ type: 'file', id: f.id, name: f.name, workspaceId: wsId, reportedUserId: f.uploaded_by })
      : undefined,
    extra: extraItems?.(f),
  });

  const handleRename = async () => {
    if (!renameTarget || !renameName.trim()) return;
    if (await renameItem(renameTarget, renameName, t, locale)) { setRenameTarget(null); refresh(); }
  };

  const handleMove = async (folderId: string | null) => {
    if (!moveTarget) return;
    if (await moveItem(moveTarget, folderId, files, t)) { setMoveTarget(null); refresh(); }
  };

  const handleDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await trashFile(deleteTarget, t);
      const gone = [deleteTarget.id];
      if (deleteTarget.twin && deleteTarget.withTwin !== false) gone.push(deleteTarget.twin.id);
      onGone?.(gone);
      setDeleteTarget(null);
      refresh();
    } catch (err) {
      toast.error(t('common.error.deleteFailed'), apiErrorMessage(err, t('files.error.theItemCouldNotBeDeleted')));
    }
    setDeleting(false);
  };

  const element: ReactNode = (
    <>
      <ContextMenu
        position={ctxPos}
        label={ctxFile ? t('common.accessibility.actionsForName', { name: ctxFile.name }) : undefined}
        onClose={() => { setCtxPos(null); setCtxFile(null); }}
        items={ctxFile ? items(ctxFile) : []}
      />
      <DeleteItemDialog target={deleteTarget} deleting={deleting} onChange={setDeleteTarget} onClose={() => setDeleteTarget(null)} onConfirm={handleDelete} />
      <RenameDialog open={!!renameTarget} name={renameName} onNameChange={setRenameName} onClose={() => setRenameTarget(null)} onSubmit={handleRename} />
      {moveTarget && (
        <FolderPickerDialog
          open
          onClose={() => setMoveTarget(null)}
          workspaceId={wsId}
          selectedId={null}
          onSelect={(id) => handleMove(id)}
          title={t('files.tooltip.moveToFolder')}
          confirmLabel={t('files.action.move')}
          excludeId={null}
        />
      )}
      <ShareModal
        open={!!shareTarget}
        target={shareTarget?.target ?? null}
        name={shareTarget?.name ?? ''}
        workspaceId={wsId}
        onClose={() => { setShareTarget(null); refresh(); }}
      />
      <LockModal open={!!lockTarget} target={lockTarget} onClose={() => setLockTarget(null)} onDone={refresh} />
      <HideModal open={!!hideTarget} target={hideTarget} onClose={() => setHideTarget(null)} onDone={refresh} />
      <FileInfoDialog target={infoTarget} onClose={() => setInfoTarget(null)} />
      <ReportDialog target={reportTarget} onClose={() => setReportTarget(null)} />
      <AddToGroupDialog target={groupTarget} groups={groups} onClose={() => setGroupTarget(null)} />
      <VersionUploadInput
        inputRef={(el) => { versionInput.current = el; }}
        onPick={(file) => { if (versionTarget && wsId) uploadNewVersion(wsId, versionTarget, file, t); setVersionTarget(null); }}
      />
    </>
  );

  return { onContextMenu, element, refresh };
}
