/**
 * The Music section's player bar, pinned to the bottom of every /music page:
 * the cover and title (a link to Now playing), the transport and a seek bar in
 * the middle, and favourite, lyrics, queue, the device chip and volume on the
 * right. It renders nothing while the queue is empty, and stays out of sight
 * on Now playing, which carries the same controls.
 *
 * Playback itself lives in the music-player store, so the bar can unmount
 * (leaving Music) and remount without a gap in the sound. The bar is also the
 * one place that reads the current song's own tags (cover, lyrics) and hands
 * them to the store for the lock screen and the Now playing page.
 *
 * Phase 1 has no device handoff: "This browser" is a plain label, not a menu.
 */
import { useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Heart, ListMusic, MicVocal, MonitorSpeaker, Music, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume2, VolumeX,
} from 'lucide-react';
import { mmss } from '@dosya-dev/audio-player';
import { useAudioTags } from '@/components/audio/use-audio-tags';
import { useAudioKeys } from '@/components/audio/use-audio-keys';
import { useFavouriteFiles } from '@/hooks/use-favourite-files';
import { fileRawUrl } from '@/lib/file-url';
import { overlayOwnsKeyboard } from '@/lib/overlay-keyboard';
import { useT } from '@/lib/i18n';
import { setMediaMetadata, useMusicPlayer, useNowPlayingTags, type QueueTrack } from '@/stores/music-player';

const ICON_BTN =
  'inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** True while something else owns the keyboard: a dialog, a menu, or the file viewer. */
function keysAreOurs(): boolean {
  return !overlayOwnsKeyboard(document.activeElement) && document.querySelector('[data-viewer-root]') === null;
}

export function PlayerBar() {
  const track = useMusicPlayer((s) => s.queue[s.index] ?? null);
  if (!track) return null;
  return (
    <>
      {/* Keyed per song so the old song's tags never show against the new one. */}
      <TagReader key={track.fileId} track={track} />
      <PlayerBarInner track={track} />
    </>
  );
}

/** One tag read per song, shared with Now playing and the lock screen. */
function TagReader({ track }: { track: QueueTrack }) {
  const { tags, artworkUrl } = useAudioTags(fileRawUrl({ fileId: track.fileId }), track.name);
  useEffect(() => {
    useNowPlayingTags.setState({ fileId: track.fileId, tags, artworkUrl });
    setMediaMetadata(track, artworkUrl);
  }, [track, tags, artworkUrl]);
  return null;
}

function PlayerBarInner({ track }: { track: QueueTrack }) {
  const t = useT();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const rootRef = useRef<HTMLDivElement>(null);

  const playing = useMusicPlayer((s) => s.playing);
  const shuffle = useMusicPlayer((s) => s.shuffle);
  const repeat = useMusicPlayer((s) => s.repeat);
  const volume = useMusicPlayer((s) => s.volume);
  const muted = useMusicPlayer((s) => s.muted);
  const player = useMusicPlayer.getState;

  const { ids: favourites, toggle: toggleFavourite } = useFavouriteFiles();
  const favourite = favourites.has(track.fileId);

  const artworkUrl = useNowPlayingTags((s) => (s.fileId === track.fileId ? s.artworkUrl : null));

  // While a dialog, a menu or the file viewer has the keyboard, the bar leaves
  // every key alone (not even preventDefault), so those keep Space and arrows.
  useAudioKeys({
    toggle: () => player().toggle(),
    seekBy: (d) => player().seek(player().position + d),
    nextTrack: (dir) => { if (dir > 0) player().next(); else player().prev(); },
    toggleMute: () => player().toggleMute(),
  }, rootRef, keysAreOurs);

  // Now playing carries the same controls, so the bar steps aside there; its
  // tag reader and keys stay live.
  if (pathname === '/music/now-playing') return null;
  const openPanel = (which: 'queue' | 'lyrics') => navigate(`/music/now-playing?panel=${which}`);

  const repeatLabel = repeat === 'one' ? t('music.accessibility.repeatOne')
    : repeat === 'all' ? t('music.accessibility.repeatAll')
    : t('music.accessibility.repeat');
  const effectiveVolume = muted ? 0 : volume;

  return (
    <div
      ref={rootRef}
      data-player-bar
      role="region"
      aria-label={t('music.label.player')}
      className="dark sticky bottom-0 z-20 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border bg-card px-4 py-2.5 text-foreground sm:px-5"
    >
      <Link
        to="/music/now-playing"
        aria-label={t('music.accessibility.openNowPlaying')}
        className="flex min-w-0 flex-[1_1_220px] items-center gap-3 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted">
          {artworkUrl
            ? <img src={artworkUrl} alt="" className="size-full object-cover" />
            : <Music className="size-5 text-muted-foreground" aria-hidden />}
        </span>
        <span className="flex min-w-0 flex-col">
          <span dir="auto" className="truncate text-sm font-semibold">{track.title}</span>
          {track.artist && <span dir="auto" className="truncate text-xs text-muted-foreground">{track.artist}</span>}
        </span>
      </Link>

      <div className="flex min-w-0 flex-[2_1_360px] flex-col items-center gap-1">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => player().toggleShuffle()}
            aria-label={t('music.accessibility.shuffle')}
            aria-pressed={shuffle}
            className={`${ICON_BTN} ${shuffle ? 'text-green-700 hover:text-green-800 dark:text-green-400 dark:hover:text-green-300' : ''}`}
          >
            <Shuffle className="size-[17px]" aria-hidden />
          </button>
          <button type="button" onClick={() => player().prev()} aria-label={t('common.accessibility.previousTrack')} className={ICON_BTN}>
            <SkipBack className="size-[18px] fill-current rtl:-scale-x-100" aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => player().toggle()}
            aria-label={playing ? t('common.accessibility.pause') : t('common.accessibility.play')}
            className="inline-flex size-10 items-center justify-center rounded-full bg-foreground text-background transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {playing ? <Pause className="size-4 fill-current" aria-hidden /> : <Play className="size-4 fill-current rtl:-scale-x-100" aria-hidden />}
          </button>
          <button type="button" onClick={() => player().next()} aria-label={t('common.accessibility.nextTrack')} className={ICON_BTN}>
            <SkipForward className="size-[18px] fill-current rtl:-scale-x-100" aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => player().cycleRepeat()}
            aria-label={repeatLabel}
            aria-pressed={repeat !== 'off'}
            className={`${ICON_BTN} ${repeat !== 'off' ? 'text-green-700 hover:text-green-800 dark:text-green-400 dark:hover:text-green-300' : ''}`}
          >
            {repeat === 'one' ? <Repeat1 className="size-[17px]" aria-hidden /> : <Repeat className="size-[17px]" aria-hidden />}
          </button>
        </div>
        <BarProgress />
      </div>

      <div className="flex flex-[1_1_220px] items-center justify-end gap-1">
        <button
          type="button"
          onClick={() => { void toggleFavourite(track.fileId); }}
          aria-label={favourite ? t('music.accessibility.removeFromFavourites') : t('music.accessibility.addToFavourites')}
          aria-pressed={favourite}
          className={`${ICON_BTN} ${favourite ? 'text-green-700 hover:text-green-800 dark:text-green-400 dark:hover:text-green-300' : ''}`}
        >
          <Heart className={`size-[17px] ${favourite ? 'fill-current' : ''}`} aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => openPanel('lyrics')}
          aria-label={t('common.action.lyrics')}
          className={ICON_BTN}
        >
          <MicVocal className="size-[17px]" aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => openPanel('queue')}
          aria-label={t('music.accessibility.queue')}
          className={ICON_BTN}
        >
          <ListMusic className="size-[17px]" aria-hidden />
        </button>
        <span
          title={t('music.tooltip.playingOnThisBrowser')}
          className="mx-1 inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full border border-border px-2.5 text-xs text-green-400"
        >
          <MonitorSpeaker className="size-3.5" aria-hidden />
          {t('music.label.thisBrowser')}
        </span>
        <button
          type="button"
          onClick={() => player().toggleMute()}
          aria-label={muted ? t('common.accessibility.unmute') : t('common.accessibility.mute')}
          className={ICON_BTN}
        >
          {effectiveVolume === 0 ? <VolumeX className="size-4" aria-hidden /> : <Volume2 className="size-4 rtl:-scale-x-100" aria-hidden />}
        </button>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={effectiveVolume}
          onChange={(e) => player().setVolume(Number(e.target.value))}
          aria-label={t('common.accessibility.volume')}
          className="h-1 w-20 cursor-pointer accent-foreground"
        />
      </div>
    </div>
  );
}

/** The seek bar and times: the only part of the bar that redraws on every position tick. */
function BarProgress() {
  const t = useT();
  const position = useMusicPlayer((s) => s.position);
  const duration = useMusicPlayer((s) => s.duration);
  const shown = duration > 0 ? Math.min(position, duration) : position;
  return (
    <div className="flex w-full max-w-[560px] items-center gap-2.5 font-mono text-[11px] tabular-nums text-muted-foreground">
      <span className="w-10 text-end">{mmss(shown)}</span>
      <input
        type="range"
        min={0}
        max={duration > 0 ? duration : 0}
        step={0.1}
        value={shown}
        disabled={duration <= 0}
        onChange={(e) => useMusicPlayer.getState().seek(Number(e.target.value))}
        aria-label={t('common.accessibility.seek')}
        aria-valuetext={t('music.accessibility.positionOfDuration', { position: mmss(shown), duration: mmss(duration) })}
        className="h-1 flex-1 cursor-pointer accent-green-500 disabled:cursor-default"
      />
      <span className="w-10">{duration > 0 ? mmss(duration) : '--:--'}</span>
    </div>
  );
}
