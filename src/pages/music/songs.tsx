/**
 * Music > Songs: every song the member can open, as a table sorted by title,
 * artist, album or date added (click a heading; click again to reverse).
 *
 * There is no virtualiser in the web app, so the table is progressive instead:
 * the library API is read in pages of 500 (next_cursor), and 200 rows are drawn
 * at a time with "Show more songs". Sorting and the filters work over the songs
 * loaded so far; a filter loads the rest first, so it never misses a song.
 *
 * ?filter= comes from Listen now's shelves: favourites, recent (last 30 days),
 * untagged (no readable tags), top (most played in the last 30 days: the
 * server picks and orders them, so that view keeps the server's order until a
 * heading is clicked).
 *
 * Search goes to the API's `q`. A row plays the shown order from that song.
 */
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Heart, Music, Search } from 'lucide-react';
import { mmss } from '@dosya-dev/audio-player';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { ListCover } from '@/components/music/list-cover';
import { MusicEmptyLibrary, useMusicLibraryEmpty } from '@/components/music/music-onboarding';
import { songTitleOf, songToTrack } from '@/components/music/queue-tracks';
import { MUSIC_QUERY_ROOT, MUSIC_STALE_MS } from '@/hooks/use-music';
import { useFavouriteFiles } from '@/hooks/use-favourite-files';
import { formatNumber, formatShortDate } from '@/lib/format-locale';
import { useT } from '@/lib/i18n';
import { getLibrary, type LibrarySong } from '@/lib/music-api';
import { toast } from '@/lib/toast';
import { useMusicPlayer } from '@/stores/music-player';
import { useWorkspace } from '@/stores/workspace';
import type { MessageKey } from '@/i18n/keys';

/** The library API's largest page (library.ts accepts limit 1..500): the fewest requests when every song is read. */
const PAGE = 500;
const ROWS_STEP = 200;
const NEW_DAYS = 30;

export type SongFilter = 'all' | 'favourites' | 'recent' | 'top' | 'untagged';
type SortKey = 'title' | 'artist' | 'album' | 'added';

const FILTERS: { id: SongFilter; labelKey: MessageKey }[] = [
  { id: 'all', labelKey: 'music.label.allSongs' },
  { id: 'favourites', labelKey: 'music.label.favourites' },
  { id: 'recent', labelKey: 'music.label.recentlyAdded' },
  { id: 'top', labelKey: 'music.label.mostPlayed' },
  { id: 'untagged', labelKey: 'music.label.missingTags' },
];

const COLS = 'grid-cols-[minmax(0,1fr)_2rem_3.5rem] sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)_2rem_3.5rem] lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)_minmax(0,2fr)_5.5rem_2rem_3.5rem]';

const untagged = (s: LibrarySong) => s.status === undefined || s.status === 'none' || s.status === 'error';

function parseFilter(v: string | null): SongFilter {
  return FILTERS.some((f) => f.id === v) ? (v as SongFilter) : 'all';
}

export function sortSongs(songs: LibrarySong[], key: SortKey, dir: 'asc' | 'desc'): LibrarySong[] {
  const text = (s: LibrarySong) => (key === 'title' ? songTitleOf(s) : key === 'artist' ? (s.artist ?? '') : (s.album ?? ''));
  const sign = dir === 'asc' ? 1 : -1;
  return songs.slice().sort((a, b) => {
    const r = key === 'added' ? a.created_at - b.created_at : text(a).localeCompare(text(b));
    return sign * (r || songTitleOf(a).localeCompare(songTitleOf(b)));
  });
}

function Heading({ id, label, className = '', sort, onSort }: {
  id: SortKey; label: string; className?: string; sort: { key: SortKey; dir: 'asc' | 'desc' } | null; onSort: (k: SortKey) => void;
}) {
  const t = useT();
  return (
    <span role="columnheader" aria-sort={sort?.key === id ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className={className}>
      <button
        type="button"
        data-sort={id}
        aria-label={t('music.accessibility.sortByColumn', { column: label })}
        onClick={() => onSort(id)}
        className="inline-flex items-center gap-1 uppercase tracking-wide hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        {label}
        {sort?.key === id && (sort.dir === 'asc' ? <ArrowUp className="size-3" aria-hidden="true" /> : <ArrowDown className="size-3" aria-hidden="true" />)}
      </button>
    </span>
  );
}

export default function MusicSongsPage() {
  const t = useT();
  const ws = useWorkspace((s) => s.activeId);
  const [params, setParams] = useSearchParams();
  const filter = parseFilter(params.get('filter'));
  const favourites = useFavouriteFiles();
  const libraryEmpty = useMusicLibraryEmpty();
  const currentFileId = useMusicPlayer((s) => s.queue[s.index]?.fileId ?? null);

  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(id);
  }, [search]);

  const top = filter === 'top';
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' } | null>(null);
  const [shown, setShown] = useState(ROWS_STEP);

  const query = useInfiniteQuery({
    queryKey: [MUSIC_QUERY_ROOT, ws, 'songs-table', q, top],
    queryFn: ({ pageParam }) => getLibrary(ws, { view: 'songs', q: q || undefined, top: top || undefined, cursor: pageParam, limit: PAGE }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    enabled: !!ws,
    // A new search keeps the old rows on screen until its own arrive.
    placeholderData: keepPreviousData,
    // Up to 20 pages: never re-read them all because the window got focus.
    staleTime: MUSIC_STALE_MS,
    refetchOnWindowFocus: false,
  });
  const { hasNextPage, isFetchingNextPage, fetchNextPage, isFetchNextPageError } = query;

  // A filter or a sort other than the default looks at every song, so the rest are read (at most the API's 10,000 rows,
  // about 20 pages) before the table is drawn: otherwise rows would jump when the next page lands.
  // A page that fails stops the loop (hasNextPage stays true, so it would refire forever): the error
  // and a Try again button show instead, and only that button asks again.
  const needAll = filter !== 'all' || sort !== null;
  const pagesLoaded = query.data?.pages.length ?? 0;
  useEffect(() => {
    if (needAll && hasNextPage && !isFetchingNextPage && !isFetchNextPageError) void fetchNextPage();
  }, [needAll, pagesLoaded, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage]);
  const loadFailed = (isFetchNextPageError || (query.isError && !query.data)) && !query.isFetching;
  const loadingAll = needAll && !!hasNextPage && !loadFailed;
  const retry = () => { if (query.data) void fetchNextPage(); else void query.refetch(); };

  // The cursor is an offset over a live list, so a song can come back on the next page: keep the first copy.
  const loaded = useMemo(() => {
    const seen = new Map<string, LibrarySong>();
    for (const p of query.data?.pages ?? []) for (const s of p.items as LibrarySong[]) if (!seen.has(s.file_id)) seen.set(s.file_id, s);
    return [...seen.values()];
  }, [query.data]);
  const total = query.data?.pages[0]?.total ?? 0;

  const rows = useMemo(() => {
    const since = Math.floor(Date.now() / 1000) - NEW_DAYS * 86_400;
    const kept = loaded.filter((s) => {
      if (filter === 'favourites') return favourites.ids.has(s.file_id);
      if (filter === 'recent') return s.created_at >= since;
      if (filter === 'untagged') return untagged(s);
      return true;
    });
    // Most played arrives in play-count order; every other view is by title until a heading is clicked.
    return sort ? sortSongs(kept, sort.key, sort.dir) : top ? kept : sortSongs(kept, 'title', 'asc');
  }, [loaded, filter, favourites.ids, sort, top]);

  const setFilter = (f: SongFilter) => {
    setShown(ROWS_STEP);
    setParams((p) => { const n = new URLSearchParams(p); if (f === 'all') n.delete('filter'); else n.set('filter', f); return n; }, { replace: true });
  };
  const onSort = (key: SortKey) => {
    setShown(ROWS_STEP);
    setSort((s) => (s && s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'added' ? 'desc' : 'asc' }));
  };
  const playFrom = (index: number) => useMusicPlayer.getState().playQueue(rows.map(songToTrack), index);
  const showMore = () => {
    if (shown + ROWS_STEP > rows.length && hasNextPage && !isFetchingNextPage) void fetchNextPage();
    setShown((n) => n + ROWS_STEP);
  };

  const visible = rows.slice(0, shown);
  const moreToShow = rows.length > shown || (hasNextPage && !needAll);

  return (
    <div className="flex flex-col gap-6 px-4 pt-6 pb-14 sm:px-6 lg:px-10" data-music-page="songs">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t('music.label.songs')}</h1>
          <p className="min-h-5 text-sm text-muted-foreground tabular-nums">{query.data ? t('music.label.countSongs', { count: total }) : ''}</p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute start-2.5 top-2.5 size-4 text-muted-foreground" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('music.placeholder.searchYourSongs')}
            aria-label={t('music.placeholder.searchYourSongs')}
            className="h-9 w-full rounded-lg border border-input-border bg-transparent ps-8 pe-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring"
          />
        </div>
      </header>

      <div role="tablist" aria-label={t('music.label.songs')} className="flex gap-1 overflow-x-auto">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            role="tab"
            aria-selected={filter === f.id}
            data-filter={f.id}
            onClick={() => setFilter(f.id)}
            className={`h-9 shrink-0 rounded-lg px-3.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-ring ${filter === f.id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}
          >
            {t(f.labelKey)}
          </button>
        ))}
      </div>

      {loadFailed ? (
        <div role="alert" className="flex flex-col items-center gap-2 py-6 text-sm text-muted-foreground" data-testid="songs-load-error">
          <p>{t('common.error.somethingWentWrong')}</p>
          <Button variant="outline" onClick={retry} data-testid="songs-retry">{t('common.action.tryAgain')}</Button>
        </div>
      ) : null}

      {loadFailed && (needAll || !query.data) ? null : query.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-12 rounded-lg" />)}</div>
      ) : rows.length === 0 && !loadingAll && libraryEmpty ? (
        <MusicEmptyLibrary />
      ) : rows.length === 0 && !loadingAll ? (
        <EmptyState icon={Music} cards="rows" title={t('music.empty.noSongsFound')} description={t('search.label.tryADifferentSearchTerm')} />
      ) : (
        <div role="table" aria-label={t('music.label.songs')} aria-rowcount={rows.length + 1} className="flex flex-col" data-testid="songs-table">
          <div role="row" className={`grid ${COLS} items-center gap-3 border-b px-3 py-2 text-xs font-semibold text-muted-foreground`}>
            <Heading sort={sort} onSort={onSort} id="title" label={t('music.label.titleColumn')} />
            <Heading sort={sort} onSort={onSort} id="artist" label={t('music.label.artistColumn')} className="hidden sm:block" />
            <Heading sort={sort} onSort={onSort} id="album" label={t('music.label.albumColumn')} className="hidden lg:block" />
            <Heading sort={sort} onSort={onSort} id="added" label={t('music.label.addedColumn')} className="hidden lg:block" />
            <span role="columnheader" className="sr-only">{t('music.accessibility.addToFavourites')}</span>
            <span role="columnheader" className="text-end uppercase tracking-wide">{t('music.label.timeColumn')}</span>
          </div>
          {/* The headings stay mounted while the rest of the songs load, so a sort click keeps its keyboard focus. */}
          {loadingAll ? (
            <div className="flex flex-col gap-2 pt-2" aria-busy="true">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-12 rounded-lg" />)}</div>
          ) : visible.map((s, index) => {
            const title = songTitleOf(s);
            const current = s.file_id === currentFileId;
            const fav = favourites.ids.has(s.file_id);
            return (
              <div
                key={s.file_id}
                role="row"
                tabIndex={0}
                data-song-row={s.file_id}
                data-current={current ? 'true' : undefined}
                aria-label={t('music.accessibility.playSongTitle', { title })}
                onClick={() => playFrom(index)}
                onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); playFrom(index); } }}
                className={`grid ${COLS} cursor-default items-center gap-3 rounded-lg px-3 py-1.5 text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring ${current ? 'bg-primary/10 text-primary' : ''}`}
              >
                <span role="cell" className="flex min-w-0 items-center gap-3">
                  <ListCover fileIds={[s.file_id]} size="row" kind="album" />
                  <span className="truncate font-medium" data-cell="title" dir="auto">{title}</span>
                </span>
                <span role="cell" className="hidden min-w-0 truncate text-muted-foreground sm:block" dir="auto">{s.artist ?? ''}</span>
                <span role="cell" className="hidden min-w-0 truncate text-muted-foreground lg:block" dir="auto">{s.album ?? ''}</span>
                <span role="cell" className="hidden text-muted-foreground tabular-nums lg:block">{formatShortDate(s.created_at)}</span>
                <span role="cell" className="flex justify-center">
                  <button
                    type="button"
                    aria-label={fav ? t('music.accessibility.removeFromFavourites') : t('music.accessibility.addToFavourites')}
                    aria-pressed={fav}
                    onClick={(e) => { e.stopPropagation(); favourites.toggle(s.file_id).catch(() => toast.error(t('common.error.somethingWentWrong'))); }}
                    onKeyDown={(e) => e.stopPropagation()}
                    className="rounded-full p-1 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <Heart className={`size-4 ${fav ? 'fill-primary text-primary' : ''}`} aria-hidden="true" />
                  </button>
                </span>
                <span role="cell" className="text-end text-xs tabular-nums text-muted-foreground">{s.duration_ms ? mmss(s.duration_ms / 1000) : ''}</span>
              </div>
            );
          })}
        </div>
      )}

      {!query.isLoading && !loadingAll && !loadFailed && rows.length > 0 && (
        <div className="flex flex-col items-center gap-2">
          <p className="text-xs text-muted-foreground tabular-nums">{t('music.label.showingCountOfTotalSongs', { shown: formatNumber(visible.length), total: formatNumber(needAll ? rows.length : total) })}</p>
          {moreToShow && <Button variant="outline" onClick={showMore} disabled={isFetchingNextPage} data-testid="show-more-songs">{t('music.action.showMoreSongs')}</Button>}
        </div>
      )}
    </div>
  );
}
