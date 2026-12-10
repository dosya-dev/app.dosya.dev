// Music > Artists: the artists the song tags name, as a grid. Each opens its artist page.
// Read 100 at a time with "Load more"; the count is the server's total, not the drawn cards.
import { Link } from 'react-router-dom';
import { Mic2 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { ListCover } from '@/components/music/list-cover';
import { MusicEmptyLibrary, useMusicLibraryEmpty } from '@/components/music/music-onboarding';
import { Button } from '@/components/ui/button';
import { MUSIC_QUERY_ROOT, useMusicLibraryPaged } from '@/hooks/use-music';
import { useT } from '@/lib/i18n';
import type { TagArtist } from '@/lib/music-api';
import { useWorkspace } from '@/stores/workspace';

export default function MusicArtistsPage() {
  const t = useT();
  const artists = useMusicLibraryPaged({ view: 'artists' });
  const libraryEmpty = useMusicLibraryEmpty();
  const ws = useWorkspace((s) => s.activeId);
  const queryClient = useQueryClient();
  // useMusicLibraryPaged hands back no refetch: read the first page of this view again by its key.
  const retry = () => { void queryClient.refetchQueries({ queryKey: [MUSIC_QUERY_ROOT, ws, 'library-paged', { view: 'artists' }] }); };
  // Songs with no artist tag have no artist (the server skips them); they are still on the Songs tab.
  const items = (artists.items as TagArtist[]).filter((a) => a.key);

  return (
    <div className="flex flex-col gap-6 px-4 pt-6 pb-14 sm:px-6 lg:px-10" data-music-page="artists">
      <header className="flex flex-col gap-1">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t('music.label.artists')}</h1>
        <p className="min-h-5 text-sm text-muted-foreground tabular-nums">{!artists.isLoading && !artists.isError ? t('music.label.countArtists', { count: artists.total }) : ''}</p>
      </header>
      {artists.isLoading ? (
        <div className="grid grid-cols-2 gap-5 md:grid-cols-3 xl:grid-cols-5" aria-busy="true">
          {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="aspect-square rounded-full" />)}
        </div>
      ) : artists.isError ? (
        <ErrorState icon={Mic2} cards="rows" onRetry={retry} />
      ) : items.length === 0 && libraryEmpty ? (
        <MusicEmptyLibrary />
      ) : items.length === 0 ? (
        <EmptyState icon={Mic2} cards="rows" title={t('music.empty.noArtistsYet')} description={t('music.description.noArtistsYet')} />
      ) : (
        <div className="grid grid-cols-2 gap-x-5 gap-y-7 md:grid-cols-3 xl:grid-cols-5" data-testid="artist-grid">
          {items.map((a) => (
            <Link
              key={a.key}
              to={`/music/artists/${encodeURIComponent(a.key)}`}
              data-artist={a.key}
              className="group flex flex-col items-center gap-2.5 rounded-2xl text-center focus-visible:outline-3 focus-visible:outline-offset-4 focus-visible:outline-ring"
            >
              <div className="w-full overflow-hidden rounded-full transition-[filter] group-hover:brightness-105 [&>*]:rounded-full">
                <ListCover fileIds={[a.cover_file_id]} size="card" kind="album" />
              </div>
              <span className="flex min-w-0 max-w-full flex-col gap-1">
                <span className="truncate text-[15px] font-semibold" dir="auto">{a.artist || t('music.label.unknownArtist')}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {t('music.label.songsAndAlbums', { songs: t('music.label.countSongs', { count: a.song_count }), albums: t('music.label.countAlbums', { count: a.album_count }) })}
                </span>
              </span>
            </Link>
          ))}
        </div>
      )}
      {(artists.hasMore || artists.loadMoreFailed) && (
        <div className="flex flex-col items-center gap-2">
          {artists.loadMoreFailed && <p role="alert" className="text-sm text-muted-foreground">{t('common.error.somethingWentWrong')}</p>}
          <Button variant="outline" onClick={artists.loadMore} disabled={artists.loadingMore} data-testid="more-artists">
            {artists.loadMoreFailed ? t('common.action.tryAgain') : t('common.action.loadMore')}
          </Button>
        </div>
      )}
    </div>
  );
}
