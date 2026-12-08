// An album drawn as a Gallery: the album's Library feed as the day-grouped
// Timeline, in the album's sort, loading more as it scrolls, with the year
// scrubber on the inline end, as on Photos.
import { useEffect, useMemo, useRef } from 'react';
import { AlertCircle, Images, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Timeline } from '@/components/album/timeline';
import { YearBar, useJumpToMonth, useVisibleMonth } from '@/components/album/year-bar';
import { KIND_COPY } from '@/lib/library-request';
import { useT } from '@/lib/i18n';
import type { AlbumBodyProps } from './types';

export function GalleryBody({
  items, selected, selectable, favourites, activeId, onOpen, onToggleSelect, onSelectMany, onFavourite, onContextMenu,
}: AlbumBodyProps) {
  const t = useT();
  // The scrubber on the inline end, as on Photos.
  const monthKeys = useMemo(() => items.months.map((m) => m.key), [items.months]);
  const jump = useJumpToMonth({ monthKeys, hasMore: items.hasMore, isLoadingMore: items.isLoadingMore, loadMore: items.loadMore });
  const visibleMonth = useVisibleMonth(monthKeys);

  // Infinite scroll, as on the Photos timeline.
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
      <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-1 sm:grid-cols-[repeat(auto-fill,minmax(168px,1fr))]" aria-busy="true">
        {Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="aspect-square rounded-md" />)}
      </div>
    );
  }
  if (items.months.length === 0) return <EmptyState icon={Images} title={KIND_COPY.photos.emptyTitle} />;

  const counts = items.isPlaceholder ? {} : items.counts;
  return (
    <div className={`grid gap-4 ${Object.keys(counts).length > 0 ? 'md:grid-cols-[minmax(0,1fr)_auto]' : ''}`}>
      <div className={items.isPlaceholder ? 'opacity-60' : undefined}>
        <Timeline
          months={items.months}
          kind="media"
          selected={selected}
          favourites={favourites}
          activeId={activeId}
          selectable={selectable}
          onOpen={onOpen}
          onToggleSelect={onToggleSelect}
          onSelectMany={onSelectMany}
          onFavourite={onFavourite}
          onContextMenu={onContextMenu}
        />
        <div ref={sentinel} className="flex justify-center pt-8 pb-2">
          {items.hasMore && (
            <Button variant="outline" size="sm" disabled={items.isLoadingMore} onClick={items.loadMore}>
              {items.isLoadingMore && <Loader2 className="size-3.5 animate-spin" />} {t('common.action.loadMore')}
            </Button>
          )}
        </div>
      </div>
      <YearBar counts={counts} kind="media" current={visibleMonth} onJump={jump} />
    </div>
  );
}
