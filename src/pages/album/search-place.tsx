// Album > Photos search > one place: every visible photo and video of a
// place from the search's Places row (a town or a whole country), newest
// first, grouped by month and drawn with the Album Timeline, open-only.
// Archived photos are included and carry the Archived badge. Pages follow
// next_cursor (never the page length); an id already shown is dropped.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery } from '@tanstack/react-query';
import { AlertCircle, ArrowLeft, Images, Loader2, MapPin, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { FileViewer } from '@/components/file-viewer';
import { Timeline } from '@/components/album/timeline';
import { archivedBadgeFor } from '@/components/album/photo-search';
import { useFavouriteFiles } from '@/hooks/use-favourite-files';
import { isAlbumSearchOff, mergeSearchItems, searchAlbumPlace, type SearchItem } from '@/lib/album-api';
import { formatDateWith } from '@/lib/format-locale';
import { useT } from '@/lib/i18n';
import { takenIsWallClockOf, type LibraryItem, type MonthGroup } from '@/lib/library-request';
import { ApiError } from '@/api/client';
import { shouldRetryQuery } from '@/lib/query-client';
import { toast } from '@/lib/toast';
import { useWorkspace } from '@/stores/workspace';

const EMPTY_SET = new Set<string>();
const noop = () => {};

/** Consecutive items of the same month (in the item's zone, as the Timeline's days), newest first as loaded. */
export function monthGroupsOf(items: LibraryItem[]): MonthGroup[] {
  const groups: MonthGroup[] = [];
  for (const f of items) {
    const utc = takenIsWallClockOf(f, 'media');
    const d = new Date(f.taken_at * 1000);
    const y = utc ? d.getUTCFullYear() : d.getFullYear();
    const m = (utc ? d.getUTCMonth() : d.getMonth()) + 1;
    const key = `${y}-${String(m).padStart(2, '0')}`;
    const last = groups[groups.length - 1];
    if (last && last.key === key) { last.files.push(f); last.count++; continue; }
    const label = formatDateWith(f.taken_at, { month: 'long', year: 'numeric', ...(utc ? { timeZone: 'UTC' } : {}) });
    groups.push({ key, label, count: 1, files: [f] });
  }
  return groups;
}

export default function SearchPlacePage() {
  const { key } = useParams<{ key: string }>();
  const wsId = useWorkspace((s) => s.activeId);
  return <Place key={`${wsId}|${key ?? ''}`} wsId={wsId} placeKey={key ?? ''} />;
}

function Place({ wsId, placeKey }: { wsId: string; placeKey: string }) {
  const t = useT();
  const favourites = useFavouriteFiles();
  const [viewing, setViewing] = useState<SearchItem | null>(null);
  // The search that opened this page, so the back link returns to it.
  const backQuery = useSearchParams()[0].get('q')?.trim() ?? '';
  const q = useInfiniteQuery({
    queryKey: ['album-search-place', wsId, placeKey],
    queryFn: ({ pageParam }) => searchAlbumPlace(wsId, placeKey, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: !!wsId && !!placeKey,
    // Album (or its search) being off is an answer, not a blip, and a 429
    // would only spend more of the shared search budget: neither is retried.
    retry: (count, err) => !isAlbumSearchOff(err) && !(err instanceof ApiError && err.status === 429) && shouldRetryQuery(count, err),
  });

  const pages = q.data?.pages;
  const place = pages?.[0]?.place ?? null;
  const items = useMemo(() => (pages ?? []).reduce<SearchItem[]>((acc, p) => mergeSearchItems(acc, p.items), []), [pages]);
  const months = useMemo(() => monthGroupsOf(items), [items]);

  const { hasNextPage, isFetchingNextPage, fetchNextPage } = q;
  const loadMore = useCallback(() => { if (hasNextPage && !isFetchingNextPage) void fetchNextPage(); }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  const sentinel = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasNextPage || isFetchingNextPage || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) loadMore(); }, { rootMargin: '800px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, loadMore]);

  const onFavourite = (id: string) => {
    favourites.toggle(id).catch(() => toast.error(t('common.error.somethingWentWrong'), t('files.error.couldNotUpdateFavourites')));
  };

  const back = (
    <Link
      to={backQuery ? `/album/photos?${new URLSearchParams({ q: backQuery })}` : '/album/photos'}
      data-testid="back-to-photos"
      className="inline-flex w-fit items-center gap-1.5 rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-500"
    >
      <ArrowLeft className="size-4 rtl:-scale-x-100" /> {t('common.heading.photos')}
    </Link>
  );

  let body;
  if (q.isLoading) {
    body = (
      <div className="flex flex-col gap-4" aria-busy="true">
        <Skeleton className="h-9 w-64 rounded-lg" />
        <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-1 sm:grid-cols-[repeat(auto-fill,minmax(168px,1fr))]">
          {Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="aspect-square rounded-md" />)}
        </div>
      </div>
    );
  } else if (isAlbumSearchOff(q.error)) {
    body = <EmptyState icon={Images} title={t('album.empty.albumIsNotAvailableInThisWorkspace')} />;
  } else if (q.error && items.length === 0) {
    body = (
      <div className="flex flex-col items-center justify-center py-20 text-center" data-testid="place-error">
        <AlertCircle className="mb-4 size-12 text-muted-foreground/40" />
        <p className="mb-3 text-sm font-medium">{t('album.search.error')}</p>
        <Button variant="outline" size="sm" onClick={() => void q.refetch()}><RefreshCw className="size-3" /> {t('common.action.tryAgain')}</Button>
      </div>
    );
  } else {
    body = (
      <>
        {place && (
          <header className="flex flex-col gap-1">
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl" dir="auto">{place.name}</h1>
            {place.country && place.country !== place.name && <p className="text-sm text-muted-foreground" dir="auto">{place.country}</p>}
          </header>
        )}
        {items.length === 0 ? (
          <EmptyState icon={MapPin} title={t('album.search.noResults', { query: place?.name ?? '' })} />
        ) : (
          <div>
            <Timeline
              months={months}
              kind="media"
              selected={EMPTY_SET}
              favourites={favourites.ids}
              activeId={viewing?.id ?? null}
              selectable={false}
              onOpen={(f) => { if (f.lock_mode !== 'full_lock') setViewing(f as SearchItem); }}
              onToggleSelect={noop}
              onSelectMany={noop}
              onFavourite={onFavourite}
              badgeFor={archivedBadgeFor}
            />
            <div ref={sentinel} className="flex justify-center pt-8 pb-2">
              {hasNextPage && (
                <Button variant="outline" size="sm" disabled={isFetchingNextPage} onClick={loadMore}>
                  {isFetchingNextPage ? <><Loader2 className="size-3.5 animate-spin" /> {t('common.status.loading.loading2')}</> : t('common.action.loadMore')}
                </Button>
              )}
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <div className="flex flex-col gap-6 px-4 pt-6 pb-10 sm:px-6 lg:px-10">
      {back}
      {body}
      {viewing && (
        <FileViewer
          file={viewing}
          files={items}
          workspaceId={wsId}
          onClose={() => setViewing(null)}
          onNavigate={(f) => setViewing(f as SearchItem)}
          onRefresh={() => void q.refetch()}
          archiveMode={viewing.archived ? 'unarchive' : 'archive'}
          actions={{ isFavourite: favourites.ids.has(viewing.id), onToggleFavourite: (f) => onFavourite(f.id) }}
        />
      )}
    </div>
  );
}
