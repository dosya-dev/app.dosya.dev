/**
 * New album: a kind (Gallery by default), a title, an optional description, and the reminder that the
 * album is private until it is shared. Creating it also makes its home
 * folder (Albums/<title>) on the server, which is why the button is hidden
 * for roles without create_folders.
 */
import { useState, type FormEvent } from 'react';
import { Loader2, Lock } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useCreateAlbum } from '@/hooks/use-albums';
import type { AlbumRow } from '@/lib/album-api';
import type { AlbumLayout } from '@/lib/album-layout';
import { useT } from '@/lib/i18n';
import type { MessageKey } from '@/i18n/keys';
import { LayoutCards } from './layout-cards';
import { toast } from '@/lib/toast';

export interface CreateAlbumDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** After the album exists (the page usually opens it). */
  onCreated?: (album: AlbumRow) => void;
}

/** Server limits: title 1-120 characters, description up to 2000. */
const TITLE_MAX = 120;
const DESCRIPTION_MAX = 2000;

const CREATE_KEY: Record<AlbumLayout, MessageKey> = {
  gallery: 'album.action.createGallery',
  trip: 'album.action.createTrip',
  story: 'album.action.createStory',
  board: 'album.action.createBoard',
};
const PLACEHOLDER_KEY: Record<AlbumLayout, MessageKey> = {
  gallery: 'album.placeholder.nameGallery',
  trip: 'album.placeholder.nameTrip',
  story: 'album.placeholder.nameStory',
  board: 'album.placeholder.nameBoard',
};

export function CreateAlbumDialog({ open, onOpenChange, onCreated }: CreateAlbumDialogProps) {
  const t = useT();
  const create = useCreateAlbum();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [layout, setLayout] = useState<AlbumLayout>('gallery');

  const close = (o: boolean) => {
    if (create.isPending) return;
    if (!o) { setTitle(''); setDescription(''); setLayout('gallery'); }
    onOpenChange(o);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const name = title.trim();
    if (!name || create.isPending) return;
    const desc = description.trim();
    create.mutate({ title: name, ...(desc ? { description: desc } : {}), layout }, {
      onSuccess: (album) => {
        setTitle('');
        setDescription('');
        setLayout('gallery');
        onOpenChange(false);
        onCreated?.(album);
      },
      onError: () => toast.error(t('common.error.somethingWentWrong')),
    });
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-3xl" data-testid="create-album-dialog">
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{t('album.action.newAlbum')}</DialogTitle>
            <DialogDescription>{t('album.description.pickHowItLooks')}</DialogDescription>
          </DialogHeader>
          <LayoutCards value={layout} onChange={setLayout} />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="create-album-title" className="text-sm font-medium">{t('common.label.name')}</label>
            <Input
              id="create-album-title"
              autoFocus
              value={title}
              maxLength={TITLE_MAX}
              placeholder={t(PLACEHOLDER_KEY[layout])}
              onChange={(e) => setTitle(e.target.value)}
              dir="auto"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="create-album-description" className="text-sm font-medium">{t('album.label.descriptionOptional')}</label>
            <Textarea
              id="create-album-description"
              value={description}
              maxLength={DESCRIPTION_MAX}
              rows={3}
              onChange={(e) => setDescription(e.target.value)}
              dir="auto"
            />
          </div>
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <Lock className="size-3.5 shrink-0" />
            {t('album.description.onlyYouSeeThisAlbumUntilYouShareIt')}
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)} disabled={create.isPending}>{t('common.action.cancel')}</Button>
            <Button type="submit" disabled={!title.trim() || create.isPending}>
              {create.isPending && <Loader2 className="size-4 animate-spin" />}
              {t(CREATE_KEY[layout])}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
