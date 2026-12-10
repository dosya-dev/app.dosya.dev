/**
 * Add photos to an album: a picker over the member's Photos timeline
 * (archived ones left out), where every click selects, and one button that
 * adds the selection as pointers. Nothing is moved or copied.
 */
import { useCallback, useState } from 'react';
import { Images, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Timeline } from '@/components/album/timeline';
import { useLibrary } from '@/hooks/use-library';
import { useAddAlbumItems } from '@/hooks/use-albums';
import { KIND_COPY } from '@/lib/library-request';
import { useT } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { useWorkspace } from '@/stores/workspace';

export interface AddPhotosDialogProps {
  open: boolean;
  albumId: string;
  albumTitle: string;
  onOpenChange: (open: boolean) => void;
}

const NO_FAVOURITES = new Set<string>();
const noop = () => {};

export function AddPhotosDialog(props: AddPhotosDialogProps) {
  // Mounted only while open, so the timeline is not fetched behind a closed dialog and the selection starts empty.
  return props.open ? <Picker {...props} /> : null;
}

function Picker({ albumId, albumTitle, onOpenChange }: AddPhotosDialogProps) {
  const t = useT();
  const ws = useWorkspace((s) => s.activeId);
  const lib = useLibrary(ws ? { workspaceId: ws, kind: 'media', sort: 'taken_desc', q: '', archived: 'exclude' } : null);
  const add = useAddAlbumItems();
  const [selected, setSelected] = useState<Set<string>>(() => new Set());

  const toggle = useCallback((id: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  }), []);
  const selectMany = useCallback((ids: string[]) => setSelected((prev) => new Set([...prev, ...ids])), []);

  const onAdd = () => {
    const ids = [...selected];
    if (ids.length === 0) return;
    add.mutate({ id: albumId, fileIds: ids }, {
      onSuccess: () => {
        toast.success(t('album.status.addedToTitle', { title: albumTitle }));
        onOpenChange(false);
      },
      onError: () => toast.error(t('common.error.somethingWentWrong')),
    });
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!add.isPending) onOpenChange(o); }}>
      <DialogContent className="flex max-h-[88vh] flex-col sm:max-w-5xl" data-testid="add-photos-dialog">
        <DialogHeader>
          <DialogTitle>{t('album.action.addPhotos')}</DialogTitle>
        </DialogHeader>
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          {lib.isLoading && lib.months.length === 0 ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-1" aria-busy="true">
              {Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="aspect-square rounded-md" />)}
            </div>
          ) : lib.error && lib.months.length === 0 ? (
            <ErrorState compact icon={Images} cards="photos" description={lib.error} onRetry={lib.refresh} />
          ) : lib.months.length === 0 ? (
            <EmptyState size="compact" icon={Images} cards="photos" title={KIND_COPY.photos.emptyTitle} description={KIND_COPY.photos.emptyDescription} />
          ) : (
            <>
              <Timeline
                months={lib.months}
                kind="media"
                selected={selected}
                favourites={NO_FAVOURITES}
                activeId={null}
                onOpen={(f) => toggle(f.id)}
                onToggleSelect={toggle}
                onSelectMany={selectMany}
                onFavourite={noop}
              />
              {lib.hasMore && (
                <div className="flex justify-center pt-6">
                  <Button variant="outline" size="sm" disabled={lib.isLoadingMore} onClick={lib.loadMore}>
                    {lib.isLoadingMore ? <Loader2 className="size-3.5 animate-spin" /> : null} {t('common.action.loadMore')}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
        <DialogFooter className="items-center">
          <span className="me-auto text-sm text-muted-foreground tabular-nums">
            {selected.size > 0 ? t('common.label.totalselectedSelected', { totalSelected: selected.size }) : ''}
          </span>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={add.isPending}>{t('common.action.cancel')}</Button>
          <Button onClick={onAdd} disabled={selected.size === 0 || add.isPending} data-action="add-selected">
            {add.isPending && <Loader2 className="size-4 animate-spin" />}
            {t('album.action.addPhotos')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
