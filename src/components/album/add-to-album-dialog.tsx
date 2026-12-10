/**
 * Add the selected photos to an album: the albums the member may add to
 * (owner, editor or contributor; a viewer cannot), then a "New album" field
 * that creates one holding exactly these photos (only for a role that may
 * create folders: an album is a folder, and the server refuses the rest).
 */
import { useState, type FormEvent } from 'react';
import { Images, Loader2, Plus, SquareLibrary } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { apiErrorMessage } from '@/api/client';
import { FilePreviewImage } from '@/components/file-preview-image';
import { useAlbums, useAddAlbumItems, useCreateAlbum } from '@/hooks/use-albums';
import { usePermissions } from '@/hooks/use-permissions';
import type { AlbumAccess } from '@/lib/album-api';
import { plural } from '@/lib/library-request';
import { useT } from '@/lib/i18n';
import { toast } from '@/lib/toast';

const CAN_ADD: ReadonlySet<AlbumAccess> = new Set<AlbumAccess>(['owner', 'editor', 'contributor']);

export interface AddToAlbumDialogProps {
  open: boolean;
  fileIds: string[];
  onOpenChange: (open: boolean) => void;
  /** After the photos landed in an album. */
  onDone: () => void;
}

export function AddToAlbumDialog({ open, fileIds, onOpenChange, onDone }: AddToAlbumDialogProps) {
  const t = useT();
  const albums = useAlbums();
  const addItems = useAddAlbumItems();
  const createAlbum = useCreateAlbum();
  const { can } = usePermissions();
  const canCreate = can('create_folders');
  const [title, setTitle] = useState('');
  const busy = addItems.isPending || createAlbum.isPending;
  const targets = (albums.data ?? []).filter((a) => CAN_ADD.has(a.access));

  const finish = (albumTitle: string) => {
    toast.success(t('album.status.addedToTitle', { title: albumTitle }));
    setTitle('');
    onDone();
    onOpenChange(false);
  };
  const fail = () => toast.error(t('common.error.somethingWentWrong'));

  const addTo = (id: string, albumTitle: string) => {
    addItems.mutate({ id, fileIds }, { onSuccess: () => finish(albumTitle), onError: fail });
  };

  const onCreate = (e: FormEvent) => {
    e.preventDefault();
    const name = title.trim();
    if (!name || busy || !canCreate) return;
    createAlbum.mutate({ title: name, fileIds }, { onSuccess: () => finish(name), onError: fail });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!busy) onOpenChange(o); }}>
      <DialogContent className="sm:max-w-md" data-testid="add-to-album-dialog">
        <DialogHeader>
          <DialogTitle>{t('album.action.addToAlbum')}</DialogTitle>
        </DialogHeader>

        {albums.isLoading && (
          <div className="flex justify-center py-4" role="status" aria-label={t('common.status.loading')}>
            <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden="true" />
          </div>
        )}
        {albums.isError && !albums.data && (
          <ErrorState compact icon={SquareLibrary} cards="photos" description={apiErrorMessage(albums.error)} onRetry={() => { void albums.refetch(); }} />
        )}

        {albums.data && albums.data.length === 0 && (
          <EmptyState
            size="inline"
            icon={SquareLibrary}
            title={t('album.empty.noAlbumsYet')}
            description={canCreate ? t('album.empty.nameANewAlbumBelowToAddThesePhotos') : undefined}
          />
        )}
        {targets.length > 0 && (
          <ul className="-mx-1 flex max-h-72 flex-col gap-0.5 overflow-y-auto">
            {targets.map((a) => (
              <li key={a.id}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => addTo(a.id, a.title)}
                  className="flex w-full items-center gap-3 rounded-lg px-1 py-1.5 text-start hover:bg-muted focus-visible:outline-2 focus-visible:outline-green-500 disabled:opacity-60"
                >
                  <span className="size-10 shrink-0 overflow-hidden rounded-md bg-muted">
                    {a.cover ? (
                      <FilePreviewImage fileId={a.cover.file_id} fileName="cover.jpg" size={128} className="size-full object-cover"
                        fallback={<Images className="m-auto mt-2.5 size-5 text-muted-foreground" />} />
                    ) : <Images className="m-auto mt-2.5 size-5 text-muted-foreground" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium" dir="auto">{a.title}</span>
                    <span className="block text-xs text-muted-foreground tabular-nums">{plural('photos', a.count)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {canCreate && <form onSubmit={onCreate} className="flex flex-col gap-2 border-t pt-4">
          <label htmlFor="album-new-title" className="text-xs font-medium text-muted-foreground">{t('album.label.newAlbum')}</label>
          <div className="flex gap-2">
            <Input
              id="album-new-title"
              value={title}
              maxLength={120}
              placeholder={t('album.placeholder.albumName')}
              onChange={(e) => setTitle(e.target.value)}
              dir="auto"
            />
            <Button type="submit" disabled={!title.trim() || busy}>
              {createAlbum.isPending ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
              {t('common.action.create')}
            </Button>
          </div>
        </form>}
      </DialogContent>
    </Dialog>
  );
}
