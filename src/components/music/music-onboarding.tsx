/**
 * Music's intro, the Vault intro's sibling (components/e2ee/vault-intro.tsx):
 * a hero (badge, heading, what Music does, Listen now and Add songs, the
 * "already in Files" line and the formats) beside a picture, then two
 * explainers with their own pictures. It fills the content area without
 * scrolling: the hero grows and centres, the explainers sit at the bottom, the
 * pictures scale with the window height, and on a short window the explainer
 * pictures drop out (only a very short one scrolls).
 *
 * pages/music/layout.tsx shows it on the way in (/music/listen) until Listen
 * now is pressed once in this workspace (lib/music-intro-seen.ts), whatever
 * the library holds. Add songs uploads audio only, into a top-level "Music"
 * folder when the member may make folders (else where an upload would land
 * anyway); once an upload finishes the library is re-read every few seconds
 * for a minute ("We're reading your songs…"). Without upload permission there
 * is no Add songs.
 *
 * MusicEmptyLibrary is the compact empty state of every Music tab while the
 * library has no songs: one line and Get started back to the intro.
 */
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Car, Disc3, FileAudio, Laptop, Loader2, Music, Music2, Smartphone, Sparkles, Upload } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { musicQueryKey, useMusicHome } from '@/hooks/use-music';
import { usePermissions } from '@/hooks/use-permissions';
import { isAudio } from '@/lib/helpers';
import { useT } from '@/lib/i18n';
import { ensureMusicFolder, uploadToFolder } from '@/lib/music-upload';
import { toast } from '@/lib/toast';

/** What the Music indexer reads (AUDIO_EXTS in preview-formats; oga is Ogg under another name). */
export const MUSIC_FORMATS = ['MP3', 'M4A', 'AAC', 'FLAC', 'WAV', 'OGG', 'Opus', 'AIFF', 'WMA', 'MKA'] as const;
/** The picker's filter: every audio type the browser knows, plus the extensions it may not. */
export const MUSIC_ACCEPT = 'audio/*,.mp3,.m4a,.aac,.flac,.wav,.ogg,.oga,.opus,.aiff,.wma,.mka';

/** After an upload, how long the library is re-read while the new songs are indexed, and how often. */
export const READ_WINDOW_MS = 60_000;
export const READ_POLL_MS = 4_000;

// Same surfaces as the Vault intro: the art panels on the card colour, the chips on the page colour.
const PANEL = 'border bg-card';
const CHIP = 'border bg-background';
const LINE = 'rounded-full bg-border';

/** Listen now's answer says the library has no songs (a missing count is not "none"). */
export function libraryIsEmpty(home: { counts?: { songs?: number } } | undefined): boolean {
  return typeof home?.counts?.songs === 'number' && home.counts.songs === 0;
}

/** True once Listen now's counts say there are no songs; false while they load or when there are some. */
export function useMusicLibraryEmpty(): boolean {
  return libraryIsEmpty(useMusicHome().data);
}

type Phase = 'idle' | 'uploading' | 'reading';

export function MusicOnboarding({ wsId, onListenNow }: { wsId: string; onListenNow: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const home = useMusicHome();
  const { can, rootFolderId } = usePermissions();
  const inputRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const songs = home.data?.counts?.songs ?? 0;
  const canUpload = can('upload_files');
  const intoMusicFolder = can('create_folders');

  // While new songs are read, ask again every few seconds until one counts; give up quietly after a minute.
  useEffect(() => {
    if (phase !== 'reading' || !wsId) return;
    if (songs > 0) { setPhase('idle'); return; }
    const poll = setInterval(() => { void qc.invalidateQueries({ queryKey: musicQueryKey(wsId) }); }, READ_POLL_MS);
    const stop = setTimeout(() => setPhase('idle'), READ_WINDOW_MS);
    return () => { clearInterval(poll); clearTimeout(stop); };
  }, [phase, wsId, qc, songs]);

  const pick = async (files: File[]) => {
    const audio = files.filter((f) => isAudio(f.name));
    if (audio.length < files.length) toast.error(t('music.error.skippedFilesThatAreNotSongs'));
    if (audio.length === 0 || !wsId) return;
    setPhase('uploading');
    // A member confined to one folder uploads into it; the Music folder sits there too (the API puts a null parent there).
    const folderId = (intoMusicFolder ? await ensureMusicFolder(wsId) : null) ?? rootFolderId ?? null;
    const ids = await uploadToFolder(audio, wsId, folderId);
    void qc.invalidateQueries({ queryKey: musicQueryKey(wsId) });
    if (alive.current) setPhase(ids.some(Boolean) ? 'reading' : 'idle');
  };

  return (
    <div className="h-full overflow-y-auto" data-testid="music-intro">
      <div className="mx-auto flex min-h-full w-full max-w-[1000px] flex-col gap-6 px-4 py-6 sm:px-6 lg:px-10" data-testid="music-intro-column">
        <section className="grid flex-1 grid-cols-1 content-center items-center gap-10 lg:grid-cols-2" data-testid="music-intro-hero">
          <div className="flex flex-col items-start gap-4">
            <span className={`inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[var(--brand-text)] ${CHIP}`}>
              <Music size={14} aria-hidden />
              {t('music.label.builtFromYourFiles')}
            </span>
            <h1 className="text-3xl font-bold leading-tight tracking-tight text-foreground">
              {t('music.heading.allYourMusicInOnePlace')}
            </h1>
            <p className="max-w-[420px] text-sm leading-relaxed text-muted-foreground">
              {t('music.description.weFindTheSongsYouKeepInDosya')}
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <Button className="h-10 px-5" onClick={onListenNow} data-testid="music-intro-listen">
                {t('music.label.listenNow')}
              </Button>
              {canUpload && (
                <>
                  <Button variant="outline" className="h-10 px-5" onClick={() => inputRef.current?.click()} disabled={phase === 'uploading'} data-testid="music-intro-add-songs">
                    {phase === 'uploading' ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Upload className="size-4" aria-hidden="true" />}
                    {t('music.action.addSongs')}
                  </Button>
                  <input
                    ref={inputRef}
                    type="file"
                    multiple
                    accept={MUSIC_ACCEPT}
                    className="hidden"
                    data-testid="music-intro-add-songs-input"
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []);
                      e.target.value = '';
                      void pick(files);
                    }}
                  />
                </>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {t('music.description.alreadyHaveSongsInFiles')}{' '}
              <Link to="/files" className="font-medium text-primary-text underline underline-offset-2 hover:opacity-80" data-testid="music-intro-open-files">
                {t('music.action.openFiles')}
              </Link>
            </p>
            <p className="text-xs text-muted-foreground" data-testid="music-intro-formats">{t('music.label.supportedFormats', { formats: MUSIC_FORMATS.join(', ') })}</p>
            <p role="status" aria-live="polite" className="min-h-4 text-xs font-medium text-foreground" data-testid="music-intro-status">
              {phase === 'uploading' ? t('music.status.uploadingYourSongs') : phase === 'reading' ? (
                <span className="inline-flex items-center gap-1.5"><Loader2 className="size-3.5 animate-spin" aria-hidden="true" />{t('music.status.readingYourSongs')}</span>
              ) : null}
            </p>
          </div>
          <LibraryArt />
        </section>

        <section className="grid shrink-0 grid-cols-1 gap-6 lg:grid-cols-2" data-testid="music-intro-explainers">
          <Explainer art={<TagsArt />} title={t('music.heading.albumsAndArtistsFromYourTags')} body={t('music.description.noSortingByHand')} />
          <Explainer art={<AnywhereArt />} title={t('music.heading.playAnywhere')} body={t('music.description.playAnywhereWeb')} />
        </section>
      </div>
    </div>
  );
}

function Explainer(props: { art: ReactNode; title: string; body: string }) {
  return (
    <article className="flex flex-col gap-4">
      {props.art}
      <div className="flex flex-col gap-1.5 px-1">
        <h2 className="text-lg font-semibold tracking-tight text-foreground">{props.title}</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">{props.body}</p>
      </div>
    </article>
  );
}

function SongChip(props: { icon: ReactNode; className: string }) {
  return (
    <div className={`absolute flex w-32 flex-col gap-2.5 rounded-2xl p-3 ${CHIP} ${props.className}`}>
      <div className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-muted text-muted-foreground">{props.icon}</div>
      <div className={`h-1.5 w-full ${LINE}`} />
      <div className={`h-1.5 w-3/5 ${LINE}`} />
    </div>
  );
}

// The pictures are decoration: the headings and text carry the meaning, so
// each panel is hidden from screen readers. Their heights follow the window's.

/** Songs and albums gathered around Music's note. */
function LibraryArt() {
  return (
    <div aria-hidden data-music-art className={`relative h-[clamp(220px,38vh,360px)] overflow-hidden rounded-3xl ${PANEL}`}>
      <SongChip icon={<Disc3 size={20} />} className="start-8 top-[18%] -rotate-[9deg]" />
      <SongChip icon={<Music2 size={20} />} className="end-7 top-[14%] rotate-[8deg]" />
      <div className="absolute inset-0 flex items-center justify-center pt-[6%]">
        <div className="relative flex h-32 w-32 items-center justify-center rounded-[32px] bg-primary text-primary-foreground shadow-[0_14px_30px_rgba(0,0,0,0.22)]">
          <div className="absolute inset-2 rounded-[25px] border border-primary-foreground/20" />
          <Music size={50} strokeWidth={1.6} />
        </div>
      </div>
    </div>
  );
}

/** One song file becomes a place on an album. Dropped on a short window, as the other explainer picture. */
function TagsArt() {
  return (
    <div aria-hidden data-music-art className={`flex h-[clamp(140px,24vh,240px)] items-center justify-between rounded-[20px] px-4 sm:px-7 [@media(max-height:680px)]:hidden ${PANEL}`}>
      <div className={`flex w-[120px] items-start gap-2.5 rounded-xl p-3 sm:w-[140px] ${CHIP}`}>
        <div className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <FileAudio size={16} />
        </div>
        <div className="flex flex-1 flex-col gap-1.5 pt-1">
          <div className={`h-[5px] w-full ${LINE}`} />
          <div className={`h-[5px] w-4/5 ${LINE}`} />
          <div className={`h-[5px] w-[55%] ${LINE}`} />
        </div>
      </div>
      <div className="flex flex-col items-center gap-1.5 text-muted-foreground">
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <Sparkles size={17} strokeWidth={2.2} />
        </div>
        <ArrowRight size={20} className="rtl:-scale-x-100" />
      </div>
      <div className={`flex w-[120px] flex-col gap-2 rounded-2xl p-2.5 sm:w-[140px] ${CHIP}`}>
        <div className="flex aspect-square w-full items-center justify-center rounded-xl bg-primary text-primary-foreground">
          <Disc3 size={28} strokeWidth={1.6} />
        </div>
        <div className={`h-[5px] w-4/5 ${LINE}`} />
        <div className={`h-[5px] w-1/2 ${LINE}`} />
      </div>
    </div>
  );
}

/** The same playlist on a phone, a laptop and in the car. */
function AnywhereArt() {
  const device = (icon: ReactNode, key: string) => (
    <div key={key} className={`flex h-[72%] max-h-[120px] w-[28%] max-w-[120px] flex-col items-center justify-center gap-2.5 rounded-2xl ${CHIP}`}>
      <div className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-muted text-muted-foreground">{icon}</div>
      <div className={`h-[5px] w-1/2 ${LINE}`} />
    </div>
  );
  return (
    <div aria-hidden data-music-art className={`flex h-[clamp(140px,24vh,240px)] items-center justify-around rounded-[20px] px-4 sm:px-7 [@media(max-height:680px)]:hidden ${PANEL}`}>
      {device(<Smartphone size={20} />, 'phone')}
      {device(<Laptop size={20} />, 'laptop')}
      {device(<Car size={20} />, 'car')}
    </div>
  );
}

/** What every Music tab shows instead of its own empty state while the library has no songs. */
export function MusicEmptyLibrary() {
  const t = useT();
  return (
    <div data-music-empty-library>
      <EmptyState
        icon={Music}
        title={t('music.empty.noSongsYet')}
        description={t('music.description.addSongsToGetStarted')}
        actions={<Link to="/music/listen?intro=1" className={buttonVariants({ variant: 'default' })} data-testid="music-get-started">{t('music.action.getStarted')}</Link>}
      />
    </div>
  );
}
