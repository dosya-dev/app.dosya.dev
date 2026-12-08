// An album drawn as a Board: a tight mosaic of the photos at their own shapes,
// in CSS columns, in the order the feed comes (upload order, newest first, the
// page asks for it). No day or month headings; dates stay out of the way.
import { useEffect, useMemo, useRef } from 'react';
import { AlertCircle, Images, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { PhotoTile, VideoCard } from '@/components/library/library-view';
import { useT } from '@/lib/i18n';
import { KIND_COPY, isVideoItem, type LibraryItem } from '@/lib/library-request';
import type { AlbumBodyProps } from './types';

/** Column classes for n tiles: the responsive 2 / 3 / 4 / 5 columns, never more columns than tiles. */
function boardColumns(n: number): string {
  if (n <= 1) return 'columns-1';
  if (n === 2) return 'columns-2';
  if (n === 3) return 'columns-2 sm:columns-3';
  if (n === 4) return 'columns-2 sm:columns-3 lg:columns-4';
  return 'columns-2 sm:columns-3 lg:columns-4 xl:columns-5';
}

const SKELETON_HEIGHTS = ['h-40', 'h-56', 'h-32', 'h-48', 'h-64', 'h-36', 'h-52', 'h-44'];

export function BoardBody({
  items, selected, selectable, favourites, activeId, onOpen, onToggleSelect, onFavourite, onContextMenu, onFilesChange,
}: AlbumBodyProps) {
  const t = useT();
  const files = useMemo(() => items.months.flatMap((m) => m.files), [items.months]);
  useEffect(() => { onFilesChange?.(files); }, [files, onFilesChange]);

  const sentinel = useRef<HTMLDivElement | null>(null);
  const { hasMore, isLoadingMore, loadMore } = items;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasMore || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting) && !isLoadingMore) loadMore(); }, { rootMargin: '800px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, isLoadingMore, loadMore]);

  if (items.error && items.months.length === 0) {
    return (
      <div className="flex flex-col items-center py-20 text-center">
        <AlertCircle className="mb-4 size-12 text-destructive/40" />
        <p dir="auto" className="mb-3 max-w-80 text-sm text-muted-foreground">{items.error}</p>
        <Button variant="outline" size="sm" onClick={items.refresh}>{t('common.action.tryAgain')}</Button>
      </div>
    );
  }
  if (items.isLoading && items.months.length === 0) {
    return (
      <div className="columns-2 gap-2 sm:columns-3 lg:columns-4 xl:columns-5" aria-busy="true">
        {SKELETON_HEIGHTS.map((h, i) => <Skeleton key={i} className={`mb-2 w-full break-inside-avoid rounded-xl ${h}`} />)}
      </div>
    );
  }
  if (files.length === 0) return <EmptyState icon={Images} title={KIND_COPY.photos.emptyTitle} />;

  const anySelected = selectable && selected.size > 0;
  const tile = (f: LibraryItem) => {
    const common = {
      file: f,
      selected: selected.has(f.id),
      anySelected,
      active: activeId === f.id,
      isFavourite: favourites.has(f.id),
      unlockToken: null,
      onOpen: () => onOpen(f),
      onToggle: selectable ? () => onToggleSelect(f.id) : () => {},
      onFavourite: () => onFavourite(f.id),
      onContextMenu: (e: React.MouseEvent) => onContextMenu(e, f),
    };
    return isVideoItem(f) ? <VideoCard {...common} /> : <PhotoTile {...common} natural />;
  };

  return (
    <div className={items.isPlaceholder ? 'opacity-60' : undefined} data-testid="board-body">
      <div data-board-grid className={`${boardColumns(files.length)} gap-2`}>
        {files.map((f) => (
          <div key={f.id} className="mb-2 break-inside-avoid [&>div]:rounded-xl">{tile(f)}</div>
        ))}
      </div>
      <div ref={sentinel} className="flex justify-center pt-4 pb-2">
        {items.hasMore && (
          <Button variant="outline" size="sm" disabled={items.isLoadingMore} onClick={items.loadMore}>
            {items.isLoadingMore && <Loader2 className="size-3.5 animate-spin" />} {t('common.action.loadMore')}
          </Button>
        )}
      </div>
    </div>
  );
}
