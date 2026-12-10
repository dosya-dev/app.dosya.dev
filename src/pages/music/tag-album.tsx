/**
 * Music > one album made from song tags (/music/albums/tags/:key). Not a list
 * the member made: nothing can be edited or shared here. The songs arrive from
 * the library API already in disc and track order, and play in that order.
 */
import { useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { Disc3 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, apiErrorMessage } from '@/api/client';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { listDuration } from '@/components/music/duration';
import { ListCover } from '@/components/music/list-cover';
import { SongGroup } from '@/components/music/song-group';
import { MUSIC_QUERY_ROOT, useMusicLibraryAll } from '@/hooks/use-music';
import { useT } from '@/lib/i18n';
import type { LibrarySong } from '@/lib/music-api';
import { useWorkspace } from '@/stores/workspace';

export default function MusicTagAlbumPage() {
  const { key = '' } = useParams<{ key: string }>();
  const ws = useWorkspace((s) => s.activeId);
  return <TagAlbum key={`${ws}|${key}`} albumKey={key} ws={ws} />;
}

function TagAlbum({ albumKey, ws }: { albumKey: string; ws: string }) {
  const t = useT();
  const qc = useQueryClient();
  // Every track, however long the album: read to the end so Play queues them all.
  const q = useMusicLibraryAll({ view: 'songs', album: albumKey });
  const songs = useMemo(() => q.items as LibrarySong[], [q.items]);

  // useMusicLibraryAll hands back neither the error nor a refetch: both are read from the query by its key.
  const queryKey = [MUSIC_QUERY_ROOT, ws, 'library-all', { view: 'songs', album: albumKey }];
  const error = q.isError ? qc.getQueryCache().find({ queryKey, exact: false })?.state.error : null;
  // 404/403 keeps "not found" with no retry; any other failure is a failed load with Try again.
  const notFound = error instanceof ApiError && (error.status === 404 || error.status === 403);
  if (q.isError && !notFound) {
    return (
      <div className="px-4 pt-6 sm:px-6 lg:px-10">
        <ErrorState icon={Disc3} cards="rows" description={apiErrorMessage(error)} onRetry={() => { void qc.refetchQueries({ queryKey }); }} />
      </div>
    );
  }
  if (notFound || (q.done && songs.length === 0)) {
    return <div className="px-4 pt-6 sm:px-6 lg:px-10"><EmptyState icon={Disc3} cards="rows" title={t('music.empty.albumNotFound')} /></div>;
  }
  if (!q.done) {
    return (
      <div className="flex flex-col gap-6 px-4 pt-6 sm:px-6 lg:px-10" aria-busy="true">
        <div className="flex gap-6"><Skeleton className="size-56 rounded-2xl" /><Skeleton className="h-10 w-72 rounded-lg" /></div>
        {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-10 rounded-lg" />)}
      </div>
    );
  }

  const first = songs[0];
  const artist = first.album_artist?.trim() || first.artist?.trim() || '';
  const year = songs.map((s) => s.year).find((y) => y) ?? null;
  const duration = songs.reduce((sum, s) => sum + (s.duration_ms ?? 0), 0);
  const line = [year, `${t('music.label.countSongs', { count: q.total })}, ${listDuration(duration, t)}`].filter(Boolean).join(' · ');

  return (
    <div className="flex flex-col gap-6 px-4 pt-6 pb-14 sm:px-6 lg:px-10" data-music-page="tag-album">
      <header className="flex flex-col gap-5 sm:flex-row sm:items-end">
        <ListCover fileIds={[first.file_id]} size="hero" kind="album" />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <span className="text-xs font-semibold tracking-widest text-muted-foreground uppercase">{t('music.label.album')}</span>
          <h1 className="truncate text-3xl font-bold tracking-tight sm:text-5xl" dir="auto">{first.album?.trim() || t('music.label.unknownAlbum')}</h1>
          {artist && <p className="truncate text-lg font-medium text-foreground/80" dir="auto">{artist}</p>}
          <p className="text-sm text-muted-foreground tabular-nums">{line}</p>
        </div>
      </header>
      <SongGroup songs={songs} numbering="track" />
    </div>
  );
}
