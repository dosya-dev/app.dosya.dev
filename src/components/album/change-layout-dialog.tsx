/** Change kind: pick another layout for an album. Only `layout` is sent; the photos stay as they are. */
import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useUpdateAlbum } from '@/hooks/use-albums';
import type { AlbumRow } from '@/lib/album-api';
import { layoutOf, type AlbumLayout } from '@/lib/album-layout';
import { useT } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { LayoutCards } from './layout-cards';

export interface ChangeLayoutDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  album: AlbumRow;
}

export function ChangeLayoutDialog({ open, onOpenChange, album }: ChangeLayoutDialogProps) {
  const t = useT();
  const update = useUpdateAlbum();
  const current = layoutOf(album);
  const [picked, setPicked] = useState<AlbumLayout>(current);
  useEffect(() => { if (open) setPicked(current); }, [open, current]);

  const save = () => {
    if (update.isPending) return;
    if (picked === current) { onOpenChange(false); return; }
    update.mutate({ id: album.id, patch: { layout: picked } }, {
      onSuccess: () => onOpenChange(false),
      onError: () => toast.error(t('common.error.somethingWentWrong')),
    });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!update.isPending) onOpenChange(o); }}>
      <DialogContent className="sm:max-w-3xl" data-testid="change-layout-dialog">
        <DialogHeader>
          <DialogTitle>{t('album.label.changeHowAlbumLooks')}</DialogTitle>
          <DialogDescription>{t('album.description.pickHowItLooks')}</DialogDescription>
        </DialogHeader>
        <LayoutCards value={picked} onChange={setPicked} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={update.isPending}>{t('common.action.cancel')}</Button>
          <Button type="button" onClick={save} disabled={update.isPending}>
            {update.isPending && <Loader2 className="size-4 animate-spin" />}
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
