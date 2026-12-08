// Music > Now playing: the NowPlaying board without its "Listen on" row
// (device handoff is a later phase). Large cover, title and artist, the
// waveform (or a plain seek bar when the file is too big to analyse or its
// size is not known), the transport and favourite on the left; Up next and
// Lyrics on the right, chosen by ?panel=queue|lyrics so the player bar's
// Lyrics and Queue buttons can open either.
//
// It reads everything from the music-player store, and the cover and lyrics
// the player bar has already read from the file's own tags. The player bar
// itself stays out of sight here, since this page carries the same controls.
import { useCallback, useMemo } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ChevronLeft, Heart, Music, Pause, Play, Repeat, Repeat1, RotateCcw, RotateCw, Shuffle, SkipBack, SkipForward,
} from 'lucide-react';
import { MAX_ANALYSE_BYTES, mmss, type AudioTags } from '@dosya-dev/audio-player';
import { EmptyState } from '@/components/ui/empty-state';
import { QueuePanel } from '@/components/audio/queue-panel';
import { LyricsPanel } from '@/components/audio/lyrics-panel';
import { Waveform } from '@/components/audio/waveform';
import { useLyrics } from '@/components/audio/use-lyrics';
import { usePeaks } from '@/components/audio/use-peaks';
import { useFavouriteFiles } from '@/hooks/use-favourite-files';
import { fileRawUrl } from '@/lib/file-url';
import { extOf, humanSize } from '@/lib/helpers';
import { useT } from '@/lib/i18n';
import type { FileItem } from '@/lib/file-types';
import { useMusicPlayer, useNowPlayingTags, type QueueTrack } from '@/stores/music-player';

const ICON_BTN =
  'inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** QueuePanel lists FileItems; a queue entry carries only what the panel reads. */
const asFileItem = (q: QueueTrack) => ({ id: q.fileId, name: q.name, size_bytes: q.sizeBytes ?? 0 }) as FileItem;

export default function MusicNowPlayingPage() {
  const t = useT();
  const track = useMusicPlayer((s) => s.queue[s.index] ?? null);

  if (!track) {
    return (
      <div className="p-6" data-music-page="now-playing">
        <EmptyState
          icon={Music}
          title={t('music.empty.nothingIsPlaying')}
          description={t('music.description.pickASongAnAlbumOrAPlaylist')}
          actions={
            <Link to="/music/songs" className="rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-muted">
              {t('music.action.browseSongs')}
            </Link>
          }
        />
      </div>
    );
  }
  return <NowPlaying track={track} />;
}

function NowPlaying({ track }: { track: QueueTrack }) {
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const panel = params.get('panel') === 'lyrics' ? 'lyrics' : 'queue';

  const queue = useMusicPlayer((s) => s.queue);
  const index = useMusicPlayer((s) => s.index);
  const playing = useMusicPlayer((s) => s.playing);
  const shuffle = useMusicPlayer((s) => s.shuffle);
  const repeat = useMusicPlayer((s) => s.repeat);
  const player = useMusicPlayer.getState;

  const own = useNowPlayingTags((s) => (s.fileId === track.fileId ? s : null));
  const artworkUrl = own?.artworkUrl ?? null;
  const tags = own?.tags ?? NO_TAGS;

  const { ids: favourites, toggle: toggleFavourite } = useFavouriteFiles();
  const favourite = favourites.has(track.fileId);

  const rawUrl = fileRawUrl({ fileId: track.fileId });
  // An unknown size is treated as too big: no whole-file download just to draw bars.
  const { peaks, state: waveState } = usePeaks(rawUrl, `${track.fileId}:current`, track.sizeBytes ?? MAX_ANALYSE_BYTES + 1);

  const items = useMemo(() => queue.map(asFileItem), [queue]);
  const describe = useCallback((_: FileItem, i: number) => ({
    title: queue[i].title,
    subtitle: queue[i].artist,
    meta: queue[i].durationMs ? mmss(queue[i].durationMs! / 1000) : null,
  }), [queue]);
  const pickTrack = useCallback((i: number) => player().playAt(i), [player]);
  const details = [
    (extOf(track.name) || '').toUpperCase() || null,
    track.sizeBytes ? humanSize(track.sizeBytes) : null,
    track.name,
  ].filter(Boolean).join(' · ');

  const repeatLabel = repeat === 'one' ? t('music.accessibility.repeatOne')
    : repeat === 'all' ? t('music.accessibility.repeatAll')
    : t('music.accessibility.repeat');

  const pickPanel = (which: 'queue' | 'lyrics') => {
    const next = new URLSearchParams(params);
    next.set('panel', which);
    setParams(next, { replace: true });
  };

  return (
    <div data-music-page="now-playing" className="dark flex min-h-full flex-col bg-background text-foreground">
      <div className="flex items-center px-4 py-4 sm:px-8">
        <button
          type="button"
          // Opened straight from a link or a reload: there is nothing to go back to.
          onClick={() => (location.key === 'default' ? navigate('/music/listen') : navigate(-1))}
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronLeft className="size-4 rtl:-scale-x-100" aria-hidden />
          {t('common.back')}
        </button>
      </div>

      <div className="flex flex-1 flex-col gap-10 px-4 pb-10 sm:px-8 xl:flex-row xl:gap-14 xl:px-14">
        <div className="flex min-w-0 flex-1 flex-col items-center gap-8 lg:flex-row lg:gap-12">
          <div className="flex aspect-square w-full max-w-[440px] shrink-0 items-center justify-center overflow-hidden rounded-3xl bg-muted">
            {artworkUrl
              ? <img src={artworkUrl} alt={t('common.alternative.coverArtForTitle', { title: track.title })} className="size-full object-cover" />
              : <Music className="size-24 text-muted-foreground/60" aria-hidden />}
          </div>

          <div className="flex w-full min-w-0 flex-1 flex-col gap-7">
            <div className="flex flex-col gap-2">
              <h1 dir="auto" className="m-0 text-3xl font-bold leading-tight tracking-tight sm:text-[44px]">{track.title}</h1>
              {track.artist && <p dir="auto" className="m-0 text-lg text-muted-foreground">{track.artist}</p>}
              <p dir="auto" className="m-0 truncate font-mono text-xs text-muted-foreground/80">{details}</p>
            </div>

            <SeekArea peaks={waveState === 'ready' ? peaks : null} />

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => player().toggleShuffle()}
                aria-label={t('music.accessibility.shuffle')}
                aria-pressed={shuffle}
                className={`${ICON_BTN} ${shuffle ? 'text-green-700 hover:text-green-800 dark:text-green-400 dark:hover:text-green-300' : ''}`}
              >
                <Shuffle className="size-5" aria-hidden />
              </button>
              <button type="button" onClick={() => player().seek(player().position - 15)} aria-label={t('common.accessibility.back15Seconds')} className={ICON_BTN}>
                <RotateCcw className="size-5" aria-hidden />
              </button>
              <button type="button" onClick={() => player().prev()} aria-label={t('common.accessibility.previousTrack')} className={ICON_BTN}>
                <SkipBack className="size-[22px] fill-current rtl:-scale-x-100" aria-hidden />
              </button>
              <button
                type="button"
                onClick={() => player().toggle()}
                aria-label={playing ? t('common.accessibility.pause') : t('common.accessibility.play')}
                className="inline-flex size-[72px] items-center justify-center rounded-full bg-green-500 text-green-950 transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {playing ? <Pause className="size-7 fill-current" aria-hidden /> : <Play className="size-7 fill-current rtl:-scale-x-100" aria-hidden />}
              </button>
              <button type="button" onClick={() => player().next()} aria-label={t('common.accessibility.nextTrack')} className={ICON_BTN}>
                <SkipForward className="size-[22px] fill-current rtl:-scale-x-100" aria-hidden />
              </button>
              <button type="button" onClick={() => player().seek(player().position + 15)} aria-label={t('common.accessibility.forward15Seconds')} className={ICON_BTN}>
                <RotateCw className="size-5" aria-hidden />
              </button>
              <button
                type="button"
                onClick={() => player().cycleRepeat()}
                aria-label={repeatLabel}
                aria-pressed={repeat !== 'off'}
                className={`${ICON_BTN} ${repeat !== 'off' ? 'text-green-700 hover:text-green-800 dark:text-green-400 dark:hover:text-green-300' : ''}`}
              >
                {repeat === 'one' ? <Repeat1 className="size-5" aria-hidden /> : <Repeat className="size-5" aria-hidden />}
              </button>
              <button
                type="button"
                onClick={() => { void toggleFavourite(track.fileId); }}
                aria-label={favourite ? t('music.accessibility.removeFromFavourites') : t('music.accessibility.addToFavourites')}
                aria-pressed={favourite}
                className={`${ICON_BTN} ms-auto ${favourite ? 'text-green-700 hover:text-green-800 dark:text-green-400 dark:hover:text-green-300' : ''}`}
              >
                <Heart className={`size-5 ${favourite ? 'fill-current' : ''}`} aria-hidden />
              </button>
            </div>
          </div>
        </div>

        <aside
          aria-label={t('music.label.queueAndLyrics')}
          className="flex max-h-[640px] w-full shrink-0 flex-col overflow-hidden rounded-[20px] bg-card xl:w-[380px]"
        >
          <div className="flex gap-1 p-3">
            {(['queue', 'lyrics'] as const).map((which) => (
              <button
                key={which}
                type="button"
                onClick={() => pickPanel(which)}
                aria-pressed={panel === which}
                className={`h-[38px] flex-1 rounded-[10px] text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  panel === which ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {which === 'queue' ? t('music.label.upNext') : t('common.action.lyrics')}
              </button>
            ))}
          </div>
          <div data-music-panel={panel} className="min-h-0 flex-1 overflow-y-auto">
            {panel === 'lyrics' ? (
              <LyricsArea tags={tags} />
            ) : (
              <QueuePanel
                queue={items}
                activeIndex={index}
                playing={playing}
                folder=""
                onPick={pickTrack}
                describe={describe}
              />
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

const NO_TAGS: AudioTags = {};

// The parts below subscribe to the position themselves, so a position tick
// (several a second) redraws only them, never the cover, transport or Up next.

function SeekArea({ peaks }: { peaks: Float32Array | null }) {
  const t = useT();
  const position = useMusicPlayer((s) => s.position);
  const duration = useMusicPlayer((s) => s.duration);
  const shown = duration > 0 ? Math.min(position, duration) : position;
  const seek = (sec: number) => useMusicPlayer.getState().seek(sec);
  return (
    <div className="flex flex-col gap-2">
      {peaks ? (
        <Waveform peaks={peaks} position={shown} duration={duration} loop={null} onSeek={seek} />
      ) : (
        <div dir="ltr" className="flex h-[72px] items-center">
          <input
            type="range"
            min={0}
            max={duration > 0 ? duration : 0}
            step={0.1}
            value={shown}
            disabled={duration <= 0}
            onChange={(e) => seek(Number(e.target.value))}
            aria-label={t('common.accessibility.seek')}
            aria-valuetext={t('music.accessibility.positionOfDuration', { position: mmss(shown), duration: mmss(duration) })}
            className="w-full cursor-pointer accent-green-500"
          />
        </div>
      )}
      <div className="flex justify-between font-mono text-xs tabular-nums text-muted-foreground">
        <span>{mmss(shown)}</span>
        <span>{duration > 0 ? mmss(duration) : '--:--'}</span>
      </div>
    </div>
  );
}

function LyricsArea({ tags }: { tags: AudioTags }) {
  const position = useMusicPlayer((s) => s.position);
  const lyrics = useLyrics(tags);
  return <LyricsPanel lines={lyrics?.lines ?? null} synced={lyrics?.synced ?? false} position={position} />;
}
