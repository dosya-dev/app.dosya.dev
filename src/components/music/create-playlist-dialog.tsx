/**
 * New playlist (a name and an optional description) and, with `list`, Edit
 * playlist. A playlist is private until it is shared. When the create call
 * made the list but a later batch of songs failed (PartialCreateError), the
 * list still opens and a toast says some songs were not added.
 */
import { useState, type FormEvent } from 'react';
import { Loader2, Lock } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useCreateMusicList, useUpdateMusicList } from '@/hooks/use-music';
import { PartialCreateError, type MusicList } from '@/lib/music-api';
import { useT } from '@/lib/i18n';
import { toast } from '@/lib/toast';

export interface CreatePlaylistDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** After the playlist exists (the page opens it). */
  onCreated?: (list: MusicList) => void;
  /** Edit this list instead of making a new one. */
  list?: MusicList;
  /** Songs to start the new playlist with. */
  fileIds?: string[];
}

const TITLE_MAX = 120;
const DESCRIPTION_MAX = 2000;

export function CreatePlaylistDialog(props: CreatePlaylistDialogProps) {
  // Mounted only while open, so the fields start from the list (or empty) every time.
  return props.open ? <Form {...props} /> : null;
}

function Form({ onOpenChange, onCreated, list, fileIds }: CreatePlaylistDialogProps) {
  const t = useT();
  const create = useCreateMusicList();
  const update = useUpdateMusicList();
  const [title, setTitle] = useState(list?.title ?? '');
  const [description, setDescription] = useState(list?.description ?? '');
  const pending = create.isPending || update.isPending;

  const close = (o: boolean) => { if (!pending) onOpenChange(o); };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const name = title.trim();
    if (!name || pending) return;
    const desc = description.trim();
    if (list) {
      update.mutate({ id: list.id, patch: { title: name, description: desc || null } }, {
        onSuccess: () => onOpenChange(false),
        onError: () => toast.error(t('common.error.somethingWentWrong')),
      });
      return;
    }
    create.mutate({ kind: 'playlist', title: name, ...(desc ? { description: desc } : {}), ...(fileIds?.length ? { fileIds } : {}) }, {
      onSuccess: (made) => { onOpenChange(false); onCreated?.(made); },
      onError: (err) => {
        if (err instanceof PartialCreateError) {
          toast.error(t('music.status.createdWithoutAllSongs'));
          onOpenChange(false);
          onCreated?.(err.list);
          return;
        }
        toast.error(t('common.error.somethingWentWrong'));
      },
    });
  };

  return (
    <Dialog open onOpenChange={close}>
      <DialogContent className="sm:max-w-md" data-testid="create-playlist-dialog">
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{list ? t('music.heading.editPlaylist') : t('music.heading.newPlaylist')}</DialogTitle>
            {!list && (
              <DialogDescription className="flex items-center gap-1.5">
                <Lock className="size-3.5 shrink-0" aria-hidden="true" />
                {t('music.description.onlyYouSeeThisPlaylistUntilYouShareIt')}
              </DialogDescription>
            )}
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="playlist-title" className="text-sm font-medium">{t('common.label.name')}</label>
            <Input id="playlist-title" autoFocus value={title} maxLength={TITLE_MAX} placeholder={t('music.placeholder.playlistName')} onChange={(e) => setTitle(e.target.value)} dir="auto" />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="playlist-description" className="text-sm font-medium">{t('album.label.descriptionOptional')}</label>
            <Textarea id="playlist-description" value={description} maxLength={DESCRIPTION_MAX} rows={3} onChange={(e) => setDescription(e.target.value)} dir="auto" />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)} disabled={pending}>{t('common.action.cancel')}</Button>
            <Button type="submit" disabled={!title.trim() || pending}>
              {pending && <Loader2 className="size-4 animate-spin" />}
              {list ? t('common.save') : t('common.action.create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
