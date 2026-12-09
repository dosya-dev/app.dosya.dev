/**
 * The Play / Shuffle buttons and the song table of an artist or a tag album.
 * `songs` arrive in the order they should play (album order); a row plays that
 * whole order from itself. Read-only: no reordering or removing.
 */
import { useMemo } from 'react';
import { Play, Shuffle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SongTable } from '@/components/music/song-table';
import { songToItem, songToTrack } from '@/components/music/queue-tracks';
import { useFavouriteFiles } from '@/hooks/use-favourite-files';
import { useT } from '@/lib/i18n';
import type { LibrarySong } from '@/lib/music-api';
import { toast } from '@/lib/toast';
import { useMusicPlayer } from '@/stores/music-player';

export function SongGroup({ songs, numbering }: { songs: LibrarySong[]; numbering: 'index' | 'track' }) {
  const t = useT();
  const favourites = useFavouriteFiles();
  const currentFileId = useMusicPlayer((s) => s.queue[s.index]?.fileId ?? null);
  const items = useMemo(() => songs.map(songToItem), [songs]);
  const tracks = useMemo(() => songs.map(songToTrack), [songs]);

  const playFrom = (index: number) => useMusicPlayer.getState().playQueue(tracks, index);
  const onShuffle = () => {
    if (tracks.length === 0) return;
    useMusicPlayer.setState({ shuffle: true });
    useMusicPlayer.getState().playQueue(tracks, Math.floor(Math.random() * tracks.length));
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="icon-lg"
          className="size-12 rounded-full bg-primary text-primary-foreground hover:bg-primary/90"
          onClick={() => playFrom(0)}
          disabled={tracks.length === 0}
          aria-label={t('music.action.play')}
          title={t('music.action.play')}
          data-action="play"
        >
          <Play className="size-5 fill-current" />
        </Button>
        <Button variant="outline" onClick={onShuffle} disabled={tracks.length === 0} data-action="shuffle">
          <Shuffle className="size-4" /> {t('music.action.shuffle')}
        </Button>
      </div>
      <SongTable
        items={items}
        currentFileId={currentFileId}
        canReorder={false}
        canRemove={false}
        showAddedBy={false}
        numbering={numbering}
        favourites={favourites.ids}
        onFavourite={(fid) => { favourites.toggle(fid).catch(() => toast.error(t('common.error.somethingWentWrong'))); }}
        onPlay={playFrom}
        onRemove={() => {}}
        onReorder={() => {}}
      />
    </>
  );
}
