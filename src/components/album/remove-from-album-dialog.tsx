/**
 * Photos stored in the album's own folder cannot just leave the album: the
 * album shows everything in its folder, so the server refuses with
 * in_home_folder and removes nothing. This dialog offers the two real ways
 * out, and does nothing to the files until one is chosen:
 *
 * - Move out of this album: the existing folder picker, then the same bulk
 *   move Files runs (runBulk over PUT /api/files/:id/move, bounded
 *   concurrency). Any pointer the album also held for those files is dropped
 *   afterwards.
 * - Delete: the standard "Are you sure?" confirmation, then the same trash
 *   call Files makes (POST /api/files/batch-delete, 500 ids a request).
 *
 * Both take a Live Photo's twin video along, by the same rule Files uses
 * (liveTwinIds): the twin is collapsed under its still, so it is never in the
 * list the server named, and leaving it behind would split the pair.
 */
import { useState } from 'react';
import { FolderInput, Loader2, Trash2 } from 'lucide-react';
import { api } from '@/api/client';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { FolderPickerDialog } from '@/components/folder-picker-dialog';
import { removeAlbumItems } from '@/lib/album-api';
import { runBulk } from '@/lib/bulk-run';
import { liveTwinIds, type LivePairFields } from '@/lib/live-photos';
import { useT } from '@/lib/i18n';
import { toast } from '@/lib/toast';

/** batch-delete and the album items door cap file_ids at 500 per request. */
const TRASH_CHUNK = 500;

function chunks(ids: readonly string[]): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += TRASH_CHUNK) out.push(ids.slice(i, i + TRASH_CHUNK));
  return out;
}

export interface RemoveFromAlbumDialogProps {
  open: boolean;
  workspaceId: string;
  albumId: string;
  homeFolderId: string | null;
  /** The photos the server named as living in the home folder. */
  fileIds: string[];
  /** The rows the album has loaded, so a Live Photo still's twin goes with it. */
  files?: readonly LivePairFields[];
  onOpenChange: (open: boolean) => void;
  /** After the photos were moved out or trashed. */
  onDone: () => void;
}

type Step = 'choose' | 'pick' | 'confirm-delete';

export function RemoveFromAlbumDialog({ open, workspaceId, albumId, homeFolderId, fileIds, files = [], onOpenChange, onDone }: RemoveFromAlbumDialogProps) {
  const t = useT();
  const [step, setStep] = useState<Step>('choose');
  const [busy, setBusy] = useState(false);
  const count = fileIds.length;

  const close = () => {
    if (busy) return;
    setStep('choose');
    onOpenChange(false);
  };
  const finish = () => {
    setBusy(false);
    setStep('choose');
    onOpenChange(false);
    onDone();
  };

  const twinsOf = () => liveTwinIds(files, new Set(fileIds));

  const moveTo = async (folderId: string | null) => {
    setBusy(true);
    const moveFile = (id: string) =>
      api(`/api/files/${encodeURIComponent(id)}/move`, { method: 'PUT', body: JSON.stringify({ folder_id: folderId }) });
    const res = await runBulk(fileIds, moveFile);
    const moved = fileIds.filter((_, i) => res.results[i] !== null);
    // The twin follows only a still that actually moved.
    const twins = liveTwinIds(files, new Set(moved));
    const twinRes = await runBulk(twins, moveFile);
    const movedTwins = twins.filter((_, i) => twinRes.results[i] !== null);
    // A file can sit in the folder AND be pointed at; once it is out of the folder, drop the pointer too.
    for (const chunk of chunks([...moved, ...movedTwins])) {
      await removeAlbumItems(workspaceId, albumId, chunk).catch(() => 0);
    }
    if (res.fail > 0 || twinRes.fail > 0) toast.error(t('common.error.somethingWentWrong'));
    finish();
  };

  const trash = async () => {
    setBusy(true);
    let failed = false;
    for (const chunk of chunks([...fileIds, ...twinsOf()])) {
      try {
        await api('/api/files/batch-delete', { method: 'POST', body: JSON.stringify({ workspace_id: workspaceId, file_ids: chunk }) });
      } catch { failed = true; }
    }
    if (failed) toast.error(t('common.error.somethingWentWrong'));
    finish();
  };

  return (
    <>
      <Dialog open={open && step !== 'pick'} onOpenChange={(o) => { if (!o) close(); }}>
        <DialogContent className="sm:max-w-md" data-testid="remove-from-album-dialog" data-step={step}>
          {step === 'confirm-delete' ? (
            <>
              <DialogHeader>
                <DialogTitle>{t('common.heading.areYouSure')}</DialogTitle>
                <DialogDescription>{t('album.description.youAreMovingCountPhotosToTrash', { count })}</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="outline" onClick={() => setStep('choose')} disabled={busy}>{t('common.action.cancel')}</Button>
                <Button variant="destructive" onClick={() => void trash()} disabled={busy} data-action="confirm-delete">
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
                  {t('common.action.moveToTrash')}
                </Button>
              </DialogFooter>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>{t('album.heading.storedInThisAlbumsFolder')}</DialogTitle>
                <DialogDescription>{t('album.description.countPhotosAreStoredInThisAlbumsFolder', { count })}</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="outline" onClick={close} disabled={busy}>{t('common.action.cancel')}</Button>
                <Button variant="outline" onClick={() => setStep('confirm-delete')} disabled={busy} data-action="delete">
                  <Trash2 className="size-4" /> {t('common.delete')}
                </Button>
                <Button onClick={() => setStep('pick')} disabled={busy} data-action="move-out">
                  <FolderInput className="size-4" /> {t('album.action.moveOutOfThisAlbum')}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
      <FolderPickerDialog
        open={open && step === 'pick'}
        workspaceId={workspaceId}
        excludeId={homeFolderId}
        title={t('files.label.moveTo')}
        confirmLabel={t('album.action.moveOutOfThisAlbum')}
        onClose={() => { if (!busy) setStep('choose'); }}
        onSelect={(folderId) => void moveTo(folderId)}
      />
    </>
  );
}
