/**
 * The file right-click menu and the actions behind it, shared by the Files
 * page and every other surface that draws file tiles (Album's Photos,
 * Archive, album and trip pages, through hooks/use-file-context-actions).
 *
 * One menu definition (fileMenuItems), one set of requests (renameItem,
 * copyFile, moveItem, trashFile, ...) and the dialogs that collect what they
 * need. Files keeps its own state (its dialogs also serve folders and the
 * trash); the hook owns the same state for a page that only has files.
 */
import { useState, type ReactNode } from 'react';
import {
  Copy, Download, Eye, EyeOff, Flag, FolderPlus, History, Info, Loader2, Lock, MessageSquare, Move, Pencil,
  Share2, SquarePen, Star, Trash2, Upload,
} from 'lucide-react';
import { api, apiErrorBody, apiErrorMessage } from '@/api/client';
import type { ContextMenuItem } from '@/components/context-menu';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { mostCommon } from '@/lib/drag-move';
import type { FileItem } from '@/lib/file-types';
import { formatNumber } from '@/lib/format-locale';
import { isOfficeFile } from '@/lib/helpers';
import { useLocale, useT } from '@/lib/i18n';
import { isLiveStill, twinDeleteEndpoint } from '@/lib/live-photos';
import { richText } from '@/lib/rich-text';
import { canEditText } from '@/lib/text-edit';
import { toast } from '@/lib/toast';
import { enqueue } from '@/lib/upload-runner';
import { translateExternal } from '@/lib/external-text';
import { validateFileName, validateFolderName } from '@/lib/validation-policy.generated';

type T = ReturnType<typeof useT>;
type ItemType = 'file' | 'folder';

/** What the menu needs to know and do for one file. */
export interface FileMenuContext {
  t: T;
  can: (perm: string) => boolean;
  canLock: boolean;
  canHide: boolean;
  canDelete: boolean;
  isFavourite: boolean;
  onView: () => void;
  onOpenTextEditor: () => void;
  onDownload: () => void;
  onShare: () => void;
  onComments: () => void;
  onToggleFavourite: () => void;
  onInfo: () => void;
  onRename: () => void;
  onCopy: () => void;
  onMove: () => void;
  onAddToGroup: () => void;
  onUploadVersion: () => void;
  onVersionHistory: () => void;
  onLock: () => void;
  onHide: () => void;
  onDelete: () => void;
  /**
   * Report (App Review Guideline 1.2). Left out for a file the viewer uploaded
   * themselves, which is the phone's rule: you report what someone else put
   * in front of you.
   */
  onReport?: () => void;
  /** The extension point: a surface's own items, in a group of their own just above Delete. */
  extra?: ContextMenuItem[];
}

const SEPARATOR: ContextMenuItem = { label: '', separator: true, onClick: () => {}, icon: null };

/**
 * The right-click menu of a file (not in the trash).
 *
 * Every `hidden` below mirrors the permission the matching endpoint actually
 * checks. This menu used to offer all of it to every role, so a viewer got
 * Rename, Move, Lock, Hide and Delete and found out what their role was from
 * a row of 403 toasts. Lock and Hide use the listing's own can_lock /
 * can_hide, which /api/files has always returned and which no client had
 * ever read.
 */
export function fileMenuItems(f: FileItem, c: FileMenuContext): ContextMenuItem[] {
  const { t, can } = c;
  const extra = c.extra?.filter((i) => !i.hidden) ?? [];
  return [
    { label: t('common.view'), icon: <Eye />, onClick: c.onView },
    { label: t('common.label.openInEditor'), icon: <SquarePen />, hidden: !isOfficeFile(f.name), onClick: () => window.open(`/editor/${f.id}`, '_blank') },
    { label: t('common.label.openInEditor'), icon: <SquarePen />, hidden: !canEditText(f), onClick: c.onOpenTextEditor },
    { label: t('common.action.download'), icon: <Download />, hidden: !can('download_files'), onClick: c.onDownload },
    { label: t('common.action.share'), icon: <Share2 />, hidden: !can('create_share_links'), onClick: c.onShare },
    { label: t('files.label.comments'), icon: <MessageSquare />, onClick: c.onComments },
    { label: c.isFavourite ? t('files.label.removeFavourite') : t('files.label.addToFavourites'), icon: <Star />, onClick: c.onToggleFavourite },
    { label: t('files.action.getInfo'), icon: <Info />, onClick: c.onInfo },
    SEPARATOR,
    { label: t('common.action.rename'), icon: <Pencil />, hidden: !can('rename_files'), onClick: c.onRename },
    { label: t('files.action.copy.duplicatefiles'), icon: <Copy />, hidden: !can('upload_files'), onClick: c.onCopy },
    { label: t('files.label.moveTo'), icon: <Move />, hidden: !can('upload_files'), onClick: c.onMove },
    SEPARATOR,
    { label: t('files.action.addToGroup'), icon: <FolderPlus />, onClick: c.onAddToGroup },
    { label: t('files.label.uploadNewVersion'), icon: <Upload />, hidden: !can('upload_files'), onClick: c.onUploadVersion },
    { label: t('files.label.versionHistory'), icon: <History />, onClick: c.onVersionHistory },
    { label: f.lock_mode !== 'none' ? t('common.label.unlock') : t('files.label.lock'), icon: <Lock />, hidden: !c.canLock, onClick: c.onLock },
    { label: f.is_hidden ? t('files.label.unhide') : t('files.label.hide'), icon: f.is_hidden ? <Eye /> : <EyeOff />, hidden: !c.canHide, onClick: c.onHide },
    ...(extra.length > 0 ? [SEPARATOR, ...extra] : []),
    SEPARATOR,
    { label: t('moderation.action.report'), icon: <Flag />, hidden: !c.onReport, onClick: () => c.onReport?.() },
    { label: t('common.delete'), icon: <Trash2 />, hidden: !c.canDelete, onClick: c.onDelete, danger: true },
  ];
}

// ── Requests ───────────────────────────────────────────────

/** "file" / "folder" as a lowercase noun for sentences that slot it in. */
export function nounFor(t: T, locale: string, type: string | undefined): string {
  return (type === 'folder' ? t('common.label.folder') : t('common.label.fileTitleCase')).toLocaleLowerCase(locale);
}

/**
 * Renames a file or folder; true when it was renamed.
 *
 * Both cap at 255 characters, and both must be a single path segment.
 * Checked here so a name with a slash in it fails instantly with the reason
 * rather than round-tripping into a generic "could not be renamed" - the
 * dialog stays open holding the attempted name, which is what makes the
 * message actionable.
 */
export async function renameItem(target: { id: string; type: ItemType }, name: string, t: T, locale: string): Promise<boolean> {
  const nameError = target.type === 'file' ? validateFileName(name) : validateFolderName(name);
  if (nameError) { toast.error(t('common.error.renameFailed'), translateExternal(nameError, 'toast')); return false; }
  const noun = target.type === 'file' ? t('common.label.fileTitleCase').toLocaleLowerCase(locale) : t('common.label.folder').toLocaleLowerCase(locale);
  try {
    const ep = target.type === 'file' ? `/api/files/${target.id}/rename` : `/api/folders/${target.id}/rename`;
    await api(ep, { method: 'PUT', body: JSON.stringify({ name: name.trim() }) });
    toast.success(t('common.feedback.renamed'), t('files.feedback.theRenametargettypeHasBeenRenamed', { renameTargetType: noun }));
    return true;
  } catch (err) {
    toast.error(t('common.error.renameFailed'), apiErrorMessage(err, t('files.error.theRenametargettypeCouldNotBeRenamed', { renameTargetType: noun })));
    return false;
  }
}

/** Duplicates a file into `folderId`; true when anything was copied (the listing should refresh). */
export async function copyFile(fileId: string, folderId: string | null, files: FileItem[], t: T): Promise<boolean> {
  try {
    await api(`/api/files/${fileId}/copy`, { method: 'POST', body: JSON.stringify({ folder_id: folderId }) });
    // A Live Photo copies as a pair, the same rule move follows: the copy of
    // the still would otherwise land beside a video it no longer claims, and
    // the pair would look broken in the destination. Its own try, because
    // the still's copy has already happened and cannot be taken back.
    const still = files.find((f) => f.id === fileId);
    if (still && isLiveStill(still)) {
      try {
        await api(`/api/files/${still.live_video_id}/copy`, { method: 'POST', body: JSON.stringify({ folder_id: folderId }) });
      } catch {
        toast.info(t('common.feedback.copied'), t('files.error.thePhotoWasCopiedButItsVideoCouldNotBe'));
        return true;
      }
    }
    toast.success(t('common.feedback.copied'), t('files.feedback.aCopyHasBeenAddedToThisFolder'));
    return true;
  } catch {
    toast.error(t('common.error.copyFailed'), t('files.error.theFileCouldNotBeCopied'));
    return false;
  }
}

/** A video that is in the folder already has nothing left to do. */
export function isAlreadyThere(err: unknown): boolean {
  return apiErrorBody(err)?.code === 'same_place';
}

/** Says how many Live Photo videos stayed behind although their photos moved, and why most of them did. */
export function videosLeftNote(refusals: readonly unknown[], t: T): string {
  const left = t('files.error.countLivePhotoVideosCouldNotBeMoved', { count: refusals.length });
  const reason = mostCommon(refusals.map((err) => apiErrorMessage(err, '')).filter(Boolean));
  return reason ? `${left} ${reason}` : left;
}

/** Moves a file (with its Live Photo twin) or a folder; true when it moved. */
export async function moveItem(target: { id: string; type: ItemType }, folderId: string | null, files: FileItem[], t: T): Promise<boolean> {
  try {
    const ep = target.type === 'file' ? `/api/files/${target.id}/move` : `/api/folders/${target.id}/move`;
    const body = target.type === 'file' ? { folder_id: folderId } : { parent_id: folderId };
    await api(ep, { method: 'PUT', body: JSON.stringify(body) });
    if (target.type === 'file') {
      const moved = files.find((f) => f.id === target.id);
      if (moved && isLiveStill(moved)) {
        // Its own try, as in copyFile: the photo has gone, whatever happens to its video.
        try {
          await api(`/api/files/${moved.live_video_id}/move`, { method: 'PUT', body: JSON.stringify({ folder_id: folderId }) });
        } catch (err) {
          if (!isAlreadyThere(err)) {
            toast.info(t('files.feedback.moved'), videosLeftNote([err], t));
            return true;
          }
        }
      }
    }
    toast.success(t('files.feedback.moved'), t('files.feedback.theFileHasBeenMoved'));
    return true;
  } catch {
    toast.error(t('common.error.moveFailed'), t('files.error.theFileCouldNotBeMoved'));
    return false;
  }
}

/** A single-file delete: the dialog's target. `twin` is a Live Photo still's video. */
export interface FileDeleteTarget {
  id: string;
  name: string;
  type: ItemType;
  permanent?: boolean;
  fileCount?: number;
  twin?: { id: string; name: string } | null;
  withTwin?: boolean;
}

/**
 * Deletes one file (to the trash, or for good when `permanent`), its Live
 * Photo twin along with it when asked. Throws when the file itself could not
 * be deleted.
 */
export async function trashFile(target: FileDeleteTarget, t: T): Promise<void> {
  // Another tab or device may have been first. A plain DELETE goes by where the
  // file is by then, so each says where it has to be: trashing never erases a
  // file, and erasing leaves alone one that was put back (409 not_in_trash).
  await api(`/api/files/${target.id}${target.permanent ? '?if_trashed=1' : '?trash_only=1'}`, { method: 'DELETE' });
  // The twin gets its OWN try: by the time it runs the still is already
  // gone, so letting it throw into the caller's catch left the dialog open
  // over a row that no longer exists and the listing unrefreshed. A twin
  // that refuses to follow is a leftover video, not a failed delete.
  const twinEp = twinDeleteEndpoint(target);
  let twinFailed = false;
  if (twinEp) {
    try { await api(twinEp, { method: 'DELETE' }); } catch { twinFailed = true; }
  }
  if (twinFailed) toast.info(t('common.feedback.deleted'), t('files.error.photoDeletedButItsVideoCouldNotBeDeleted'));
  else toast.success(t('common.feedback.deleted'), target.permanent ? t('files.feedback.deletetargetnameWasPermanentlyDeleted', { folderName: target.name }) : t('common.feedback.deletetargetnameWasDeleted', { deleteTargetName: target.name }));
}

export type GroupRef = { id: string; name: string; color: string };

/** The workspace's groups for Add to group; null (after saying why) when there are none to pick. */
export async function loadGroups(wsId: string, t: T): Promise<GroupRef[] | null> {
  try {
    const data = await api<{ ok: boolean; groups?: GroupRef[] }>(`/api/groups?workspace_id=${wsId}`);
    if (data.ok && data.groups && data.groups.length > 0) return data.groups;
    toast.info(t('files.feedback.noGroups'), t('files.feedback.noGroupsYetCreateOneInTheSidebar'));
  } catch { toast.error(t('common.error.somethingWentWrong'), t('files.error.couldNotLoadYourGroups')); }
  return null;
}

/**
 * Version uploads go through the shared upload runner rather than a bare
 * fetch: it sends session cookies, splits files over the multipart
 * threshold, reports progress in the upload dock, and can be canceled or
 * resumed. A single unauthenticated PUT did none of that and a large
 * version silently stalled until the browser timed it out.
 */
export function uploadNewVersion(wsId: string, fileId: string, file: File, t: T): void {
  enqueue([file], { workspace_id: wsId, folder_id: null, file_id: fileId });
  toast.info(t('files.feedback.uploadingVersion'), t('files.feedback.filenameIsUploadingTrackItInTheUploadDock', { fileName: file.name }));
}

// ── Dialogs ────────────────────────────────────────────────

export function RenameDialog({ open, name, onNameChange, onClose, onSubmit }: {
  open: boolean; name: string; onNameChange: (name: string) => void; onClose: () => void; onSubmit: () => void;
}) {
  const t = useT();
  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>{t('files.heading.rename')}</DialogTitle></DialogHeader>
        {/* autoFocus alone put the caret at the end of the existing name, so
            renaming meant selecting or deleting the old one by hand first.
            Selecting the basename (not the extension) means typing replaces
            the name and keeps ".pdf" - the usual file-manager behaviour. */}
        <Input
          value={name}
          autoFocus
          ref={(el: HTMLInputElement | null) => {
            if (!el || el.dataset.selected === name) return;
            el.dataset.selected = name;
            const dot = name.lastIndexOf('.');
            el.setSelectionRange(0, dot > 0 ? dot : name.length);
          }}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => onNameChange(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && onSubmit()}
        />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
          <Button onClick={onSubmit}>{t('common.action.rename')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The single-item delete confirm. Also drives the Files Deleted view's
 * row-level "Delete permanently" for files and folders (target.permanent),
 * since it's the same confirm flow with different copy and a destructive
 * footer. Locked (Cancel/confirm disabled, close button hidden,
 * backdrop/Escape no-op) while `deleting` is true, so a second click during
 * the request can't send a follow-up DELETE that lands on the now-trashed
 * item and silently purges it.
 */
export function DeleteItemDialog({ target, deleting, purgeProgress = null, onChange, onClose, onConfirm }: {
  target: FileDeleteTarget | null;
  deleting: boolean;
  /** Files removed so far by a multi-pass folder purge; null while none runs. */
  purgeProgress?: number | null;
  onChange: (target: FileDeleteTarget) => void;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const t = useT();
  const { locale } = useLocale();
  return (
    <Dialog open={!!target} onOpenChange={(open) => { if (!open && !deleting) onClose(); }}>
      <DialogContent className="sm:max-w-sm" showCloseButton={!deleting}>
        <DialogHeader><DialogTitle>{target?.permanent ? t('files.heading.deletePermanently') : t('files.heading.deleteDeletetargettype', { deleteTargetType: nounFor(t, locale, target?.type) })}</DialogTitle></DialogHeader>
        <p className={`text-sm ${target?.permanent ? 'text-destructive' : 'text-muted-foreground'}`}>
          {target?.permanent ? (
            richText(t('files.error.permanentlyDeleteDeletetargetnameHasfilesThisCannotBeUndone', {
              hasFiles: target?.type === 'folder' && !!target?.fileCount ? 'true' : 'other',
              fileCount: target?.fileCount ?? 0,
            }), { deleteTargetName: <span className="font-semibold text-foreground break-all"><bdi>{target?.name}</bdi></span> })
          ) : (
            richText(t('files.description.areYouSureYouWantToDeleteName'), { name: <span className="font-semibold text-foreground break-all"><bdi>{target?.name}</bdi></span> })
          )}
        </p>
        {!target?.permanent && (
          <p className="text-xs text-muted-foreground">{t('files.description.itMovesToTheTrashAndKeepsUsingStorageUntilItS')}</p>
        )}
        {target?.type === 'file' && target.twin && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={target.withTwin !== false} onChange={(e) => onChange({ ...target, withTwin: e.target.checked })} />
            <span>{t('files.label.alsoDelete')} <bdi>{target.twin.name}</bdi></span>
          </label>
        )}
        {/* A big folder is emptied over several passes; say what has gone so
            far rather than leaving a spinner with nothing behind it. */}
        {purgeProgress !== null && purgeProgress > 0 && (
          <p className="text-xs text-muted-foreground tabular-nums">
            {t('files.description.purgeprogresstolocalestringFilePurgeprogressPluralOneOtherSRemovedSoFar', { purgeProgressToLocaleString: formatNumber(purgeProgress), purgeProgress })}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={deleting}>{t('common.cancel')}</Button>
          <Button variant="destructive" onClick={onConfirm} disabled={deleting}>
            {deleting && <Loader2 className="size-4 animate-spin me-1.5" />}
            {target?.permanent ? t('files.action.deletePermanently') : t('common.delete')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function AddToGroupDialog({ target, groups, onClose }: {
  target: { id: string; name: string; type: ItemType } | null;
  groups: GroupRef[];
  onClose: () => void;
}) {
  const t = useT();
  const { locale } = useLocale();
  const [adding, setAdding] = useState<string | null>(null);
  return (
    <Dialog open={!!target} onOpenChange={onClose}>
      <DialogContent className="max-w-xs">
        <DialogHeader>
          <DialogTitle>{t('files.heading.addToGroup')}</DialogTitle>
        </DialogHeader>
        <p className="text-xs text-muted-foreground mb-2">
          {richText(t('files.label.selectAGroupForAddtogrouptargetname'), { addToGroupTargetName: <span className="font-semibold text-foreground break-all"><bdi>{target?.name}</bdi></span> })}
        </p>
        <div className="max-h-48 overflow-y-auto border rounded-lg">
          {groups.map((g) => (
            <button
              key={g.id}
              disabled={adding === g.id}
              className="w-full flex items-center gap-2.5 px-3 py-2.5 text-xs border-b last:border-b-0 hover:bg-muted/50 text-start disabled:opacity-50"
              onClick={async () => {
                if (!target) return;
                setAdding(g.id);
                try {
                  // Adding goes through POST /api/groups/:id with a body -
                  // the /files/:id and /folders/:id subroutes are DELETE-only.
                  const body = target.type === 'file' ? { file_id: target.id } : { folder_id: target.id };
                  await api(`/api/groups/${g.id}`, { method: 'POST', body: JSON.stringify(body) });
                  toast.success(t('files.action.addedToGroup'), t('files.action.theAddtogrouptargettypeWasAddedToGname', { addToGroupTargetType: nounFor(t, locale, target.type), gName: g.name }));
                  onClose();
                  // Refresh the FilesSidebar's group list (item counts)
                  window.dispatchEvent(new Event('dosya:groups-changed'));
                } catch { toast.error(t('common.error.somethingWentWrong'), t('files.error.theAddtogrouptargettypeCouldNotBeAddedToTheGroup', { addToGroupTargetType: nounFor(t, locale, target.type) })); }
                setAdding(null);
              }}
            >
              <div className="size-3 rounded-full shrink-0" style={{ background: g.color || '#a0a0a0' }} />
              <span className="flex-1 truncate" dir="auto">{g.name}</span>
              {adding === g.id && <Loader2 className="size-3 animate-spin shrink-0" />}
            </button>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The hidden picker behind "Upload new version": opens when `fileId` is set. */
export function VersionUploadInput({ inputRef, onPick }: { inputRef: (el: HTMLInputElement | null) => void; onPick: (file: File) => void }): ReactNode {
  return (
    <input
      type="file"
      ref={inputRef}
      className="hidden"
      data-testid="version-upload-input"
      onChange={(e) => {
        const file = e.target.files?.[0];
        if (file) onPick(file);
        e.target.value = '';
      }}
    />
  );
}
