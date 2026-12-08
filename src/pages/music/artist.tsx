/**
 * Music > one artist (from the song tags): the name and cover, Play / Shuffle
 * over all their songs in album order (albums by year, then disc and track),
 * their albums, and the songs.
 *
 * Two library reads, each read to the end (pages of the API's largest size),
 * so Play queues every song however many there are: the songs and the albums.
 * The name and cover come from the songs, not from a third artists read.
 */
import { useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { Mic2 } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { ListCover } from '@/components/music/list-cover';
import { inAlbumOrder } from '@/components/music/queue-tracks';
import { SongGroup } from '@/components/music/song-group';
import { useMusicLibraryAll } from '@/hooks/use-music';
import { useT } from '@/lib/i18n';
import type { LibrarySong, TagAlbum } from '@/lib/music-api';
import { useWorkspace } from '@/stores/workspace';
import { GRID, TagAlbumCard } from './albums';

export default function MusicArtistPage() {
  const { key = '' } = useParams<{ key: string }>();
  const ws = useWorkspace((s) => s.activeId);
  // Keyed, so nothing carries over from one artist or workspace to the next.
  return <Artist key={`${ws}|${key}`} artistKey={key} />;
}

function Artist({ artistKey }: { artistKey: string }) {
  const t = useT();
  const albums = useMusicLibraryAll({ view: 'albums', artist: artistKey });
  const songs = useMusicLibraryAll({ view: 'songs', artist: artistKey });

  const albumRows = albums.items as TagAlbum[];
  const ordered = useMemo(() => inAlbumOrder(songs.items as LibrarySong[]), [songs.items]);

  if (songs.isError || (songs.done && ordered.length === 0)) {
    return <div className="px-4 pt-6 sm:px-6 lg:px-10"><EmptyState icon={Mic2} title={t('music.empty.artistNotFound')} /></div>;
  }
  if (!songs.done) {
    return (
      <div className="flex flex-col gap-6 px-4 pt-6 sm:px-6 lg:px-10" aria-busy="true">
        <div className="flex gap-6"><Skeleton className="size-56 rounded-2xl" /><Skeleton className="h-10 w-72 rounded-lg" /></div>
        {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-10 rounded-lg" />)}
      </div>
    );
  }

  const name = ordered[0]?.album_artist?.trim() || ordered[0]?.artist?.trim() || t('music.label.unknownArtist');
  // The server's artist cover: the first song whose tags carry artwork, else the first song.
  const coverId = (ordered.find((s) => s.has_artwork === 1) ?? ordered[0]).file_id;

  return (
    <div className="flex flex-col gap-6 px-4 pt-6 pb-14 sm:px-6 lg:px-10" data-music-page="artist">
      <header className="flex flex-col gap-5 sm:flex-row sm:items-end">
        <ListCover fileIds={[coverId]} size="hero" kind="album" />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <span className="text-xs font-semibold tracking-widest text-muted-foreground uppercase">{t('music.label.artist')}</span>
          <h1 className="truncate text-3xl font-bold tracking-tight sm:text-5xl" dir="auto">{name}</h1>
          <p className="text-sm text-muted-foreground tabular-nums">
            {t('music.label.songsAndAlbums', { songs: t('music.label.countSongs', { count: songs.total }), albums: t('music.label.countAlbums', { count: albums.total }) })}
          </p>
        </div>
      </header>

      {albumRows.length > 0 && (
        <section className="flex flex-col gap-4" aria-labelledby="artist-albums" data-section="artist-albums">
          <h2 id="artist-albums" className="text-xl font-semibold">{t('music.label.albums')}</h2>
          <div className={GRID}>{albumRows.map((a) => <TagAlbumCard key={a.key} album={a} />)}</div>
        </section>
      )}

      <SongGroup songs={ordered} numbering="index" />
    </div>
  );
}
