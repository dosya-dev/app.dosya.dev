/**
 * Add photos to a Vault album: the Space's photo index as a grid, newest
 * first, without the photos already in the album. Multi-select.
 */
import { useMemo, useState } from 'react';
import { Images } from 'lucide-react';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { useT } from '@/lib/i18n';
import { useVaultIndex } from '@/lib/vault-album/use-vault-album';
import { VaultPhotoTile } from './vault-thumb';
import { photoLabelDate } from './vault-photos';
import { galleryOrder } from './vault-gallery-body';

export function AddVaultPhotosDialog({
  open, onOpenChange, existing, onAdd, busy = false,
}: { open: boolean; onOpenChange: (open: boolean) => void; existing: ReadonlySet<string>; onAdd: (fileIds: string[]) => void; busy?: boolean }) {
  const t = useT();
  const index = useVaultIndex();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const candidates = useMemo(() => galleryOrder((index.data ?? []).filter((e) => !existing.has(e.fileId))), [index.data, existing]);

  const toggle = (id: string) => setPicked((p) => {
    const next = new Set(p);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const close = (next: boolean) => {
    if (!next) setPicked(new Set());
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t('vault.album.addPhotos')}</DialogTitle>
        </DialogHeader>
        <div className="max-h-[60vh] overflow-y-auto">
          {index.isError && !index.data ? (
            <ErrorState compact icon={Images} cards="photos" title={t('vault.album.loadErrorTitle')} description={null} onRetry={() => { void index.refetch(); }} />
          ) : index.isLoading ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-1" aria-busy="true">
              {Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="aspect-square rounded-md" />)}
            </div>
          ) : candidates.length === 0 ? (
            <EmptyState size="compact" icon={Images} cards="photos" title={t('vault.album.noPhotos')} description={t('vault.album.noPhotosHint')} />
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-1" data-vault-add-grid>
              {candidates.map((e) => (
                <VaultPhotoTile
                  key={e.fileId}
                  entry={e}
                  label={t('common.accessibility.selectName', { name: photoLabelDate(e.taken_at) })}
                  onOpen={() => toggle(e.fileId)}
                  selected={picked.has(e.fileId)}
                  anySelected
                  onToggle={() => toggle(e.fileId)}
                />
              ))}
            </div>
          )}
        </div>
        <DialogFooter className="items-center">
          {picked.size > 0 && <span className="me-auto text-xs text-muted-foreground">{t('vault.album.selected', { count: picked.size })}</span>}
          <Button variant="outline" onClick={() => close(false)}>{t('common.cancel')}</Button>
          <Button
            disabled={picked.size === 0 || busy}
            data-vault-add-confirm
            onClick={() => {
              onAdd(candidates.filter((e) => picked.has(e.fileId)).map((e) => e.fileId));
              setPicked(new Set());
            }}
          >
            {t('vault.album.addPhotos')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
