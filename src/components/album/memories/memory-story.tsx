/**
 * One memory as a full-screen story: each photo for 5 s with one progress
 * bar per photo, then the next. The end half (or ArrowRight) steps forward,
 * the start half (or ArrowLeft) steps back; both mirror in a right-to-left
 * layout, where the start half sits on the right and ArrowRight goes back.
 * Space pauses. With reduced motion nothing advances on its own: the person
 * steps through. Videos play muted and move on when they end. The last photo
 * stays until the story is closed.
 *
 * The dialog traps focus and Escape closes it (useDialog). The ⋯ menu pauses
 * the story while it is open and offers: Save as album (a private Story
 * album), Hide this memory, Don't show this photo in Memories, and Don't show
 * memories from this day (the current photo's month-day).
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Loader2, MoreHorizontal, Pause, Play, RefreshCw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Menu } from '@/components/ui/menu';
import { FilePreviewImage } from '@/components/file-preview-image';
import { useMemoryItems, useMemoryWrites } from '@/hooks/use-memories';
import { ALBUMS_QUERY_ROOT } from '@/hooks/use-albums';
import { createAlbum, localDateParam, type MemoryCard } from '@/lib/album-api';
import { fileRawUrl } from '@/lib/file-url';
import { isVideoItem, type LibraryItem } from '@/lib/library-request';
import { dialogKeyDown, useDialog, useMediaQuery } from '@/lib/use-dialog';
import { useDir, useLocale, useT } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { memoryTitle } from './memory-title';

/** How long one photo shows before the story moves on. */
export const MEMORY_PHOTO_MS = 5000;

const pad2 = (n: number) => String(n).padStart(2, '0');

/**
 * "MM-DD" of a photo's day: the camera's own digits for a wall-clock date,
 * this device's day for a real instant (the server reads it the same way).
 */
export function monthDayOf(item: LibraryItem): string {
  const d = new Date(item.taken_at * 1000);
  return item.taken_is_wall_clock
    ? `${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
    : `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** The layout direction around `el` (its nearest `dir`), else the language's. */
function dirAround(el: HTMLElement | null, fallback: 'ltr' | 'rtl'): 'ltr' | 'rtl' {
  const d = el?.closest('[dir]')?.getAttribute('dir');
  return d === 'rtl' || d === 'ltr' ? d : fallback;
}

export function MemoryStory({ wsId, card, onClose }: { wsId: string; card: MemoryCard; onClose: () => void }) {
  const t = useT();
  const { locale } = useLocale();
  const langDir = useDir();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  // The day is fixed when the story opens: past midnight it keeps reading the
  // same card instead of asking the new day for it (404).
  const [date] = useState(() => localDateParam());
  const query = useMemoryItems(wsId, card.key, date);
  const writes = useMemoryWrites(wsId);
  const title = memoryTitle(card, t, locale);

  const [removed, setRemoved] = useState<Set<string>>(() => new Set());
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const items = (query.data?.items ?? []).filter((f) => !removed.has(f.id));
  const at = Math.min(index, Math.max(items.length - 1, 0));
  const current = items[at] as LibraryItem | undefined;
  const isLast = at >= items.length - 1;
  const isVideo = !!current && isVideoItem(current);
  const halted = paused || menuOpen;

  const { ref: dialogRef, ...dialog } = useDialog(onClose, { initialFocus: 'panel' });
  const setPanel = useCallback((el: HTMLDivElement | null) => {
    rootRef.current = el;
    dialogRef(el);
  }, [dialogRef]);

  const go = useCallback((step: 1 | -1) => {
    setIndex((i) => {
      const n = Math.min(i, Math.max(items.length - 1, 0)) + step;
      return n < 0 || n >= items.length ? Math.min(i, Math.max(items.length - 1, 0)) : n;
    });
  }, [items.length]);

  // The 5 s timer. A pause keeps what is left of the current photo's time.
  // Keyed by the photo, not the position: after a hide, a new photo can take
  // the same index and must get its full 5 s (in step with its bar).
  const currentId = current?.id ?? '';
  const left = useRef<{ id: string; ms: number }>({ id: '', ms: MEMORY_PHOTO_MS });
  useEffect(() => {
    if (reduced || halted || isVideo || !current || isLast) return;
    if (left.current.id !== currentId) left.current = { id: currentId, ms: MEMORY_PHOTO_MS };
    const started = Date.now();
    const id = setTimeout(() => go(1), left.current.ms);
    return () => {
      clearTimeout(id);
      if (left.current.id === currentId) left.current.ms = Math.max(0, left.current.ms - (Date.now() - started));
    };
  }, [reduced, halted, isVideo, current, currentId, isLast, go]);

  // A video follows the pause.
  useEffect(() => {
    const v = videoRef.current;
    if (!v || reduced) return;
    if (halted) v.pause();
    else void v.play()?.catch?.(() => {});
  }, [halted, reduced, at]);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    dialogKeyDown(e, onClose);
    if (e.defaultPrevented || menuOpen) return;
    if (e.key === ' ' || e.key === 'Spacebar') {
      // A focused button inside keeps its own Space (it presses the button).
      // The tap zones are not controls: they never take focus on a click, and
      // if one has it anyway Space still pauses.
      if (e.target instanceof HTMLButtonElement && !e.target.closest('[data-memory-zone]')) return;
      e.preventDefault();
      setPaused((p) => !p);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const forward = (e.key === 'ArrowRight') === (dirAround(rootRef.current, langDir) === 'ltr');
      go(forward ? 1 : -1);
    }
  };

  const fail = () => toast.error(t('common.error.somethingWentWrong'));

  const saveAsAlbum = async () => {
    setMenuOpen(false);
    try {
      const album = await createAlbum(wsId, { title, layout: 'story', fileIds: items.map((f) => f.id) });
      void qc.invalidateQueries({ queryKey: [ALBUMS_QUERY_ROOT, wsId] });
      toast.success(t('album.memories.saved'), undefined, {
        action: { label: t('album.memories.openAlbum'), onClick: () => navigate(`/album/${album.id}`) },
      });
    } catch {
      fail();
    }
  };

  const hideMemory = async () => {
    setMenuOpen(false);
    try {
      await writes.dismiss.mutateAsync(card.key);
    } catch {
      fail();
      return;
    }
    onClose();
    toast.info(t('album.memories.hiddenToast'), undefined, {
      action: { label: t('album.memories.undo'), onClick: () => writes.undismiss.mutateAsync(card.key).catch(fail) },
    });
  };

  const hidePhoto = async () => {
    setMenuOpen(false);
    if (!current) return;
    const id = current.id;
    try {
      await writes.hideFiles.mutateAsync([id]);
    } catch {
      fail();
      return;
    }
    toast.info(t('album.memories.photoHiddenToast'));
    if (items.length <= 1) { onClose(); return; }
    setRemoved((s) => new Set(s).add(id));
  };

  const hideDay = async () => {
    setMenuOpen(false);
    if (!current) return;
    const key = `day:${monthDayOf(current)}`;
    try {
      await writes.dismiss.mutateAsync(key);
    } catch {
      fail();
      return;
    }
    onClose();
    toast.info(t('album.memories.dayHiddenToast'), undefined, {
      action: { label: t('album.memories.undo'), onClick: () => writes.undismiss.mutateAsync(key).catch(fail) },
    });
  };

  let stage;
  if (query.isPending) {
    stage = <Loader2 className="size-8 animate-spin text-white/70" aria-hidden />;
  } else if (!query.data || !current) {
    // The error stage only without photos: a failed re-read keeps the list.
    stage = (
      <div className="flex flex-col items-center gap-3 text-center text-white" data-testid="memory-error">
        <p className="text-sm font-medium">{t('album.memories.error')}</p>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()}><RefreshCw className="size-3" /> {t('common.action.tryAgain')}</Button>
      </div>
    );
  } else {
    stage = (
      <>
        {isVideo ? (
          <video
            key={current.id}
            ref={videoRef}
            data-testid="memory-video"
            src={fileRawUrl({ fileId: current.id })}
            muted
            playsInline
            autoPlay={!reduced}
            controls={reduced}
            onEnded={() => { if (!reduced && !isLast) go(1); }}
            className="max-h-full max-w-full object-contain"
          />
        ) : (
          <FilePreviewImage
            fileId={current.id}
            fileName={current.name}
            size={1600}
            alt=""
            className="max-h-full max-w-full object-contain"
            fallback={<div className="size-24 rounded-lg bg-white/10" />}
          />
        )}
        <p className="sr-only" data-testid="memory-position">{t('album.memories.photoOf', { current: at + 1, total: items.length })}</p>
        {/* Tap zones: start half back, end half forward (logical, so they mirror in RTL). */}
        <button type="button" tabIndex={-1} aria-hidden data-testid="memory-zone-previous" data-memory-zone onMouseDown={(e) => e.preventDefault()} onClick={() => go(-1)} className="absolute inset-y-0 start-0 w-1/2 cursor-w-resize rtl:cursor-e-resize focus:outline-none" />
        <button type="button" tabIndex={-1} aria-hidden data-testid="memory-zone-next" data-memory-zone onMouseDown={(e) => e.preventDefault()} onClick={() => go(1)} className="absolute inset-y-0 end-0 w-1/2 cursor-e-resize rtl:cursor-w-resize focus:outline-none" />
        {/* Visible steps for the keyboard and the mouse: logical sides, chevrons
            mirrored in RTL. aria-disabled, not disabled, at the ends: a
            disabled button would drop keyboard focus to the page. */}
        <Button
          variant="ghost"
          size="icon"
          data-testid="memory-previous"
          aria-label={t('album.memories.previous')}
          aria-disabled={at === 0}
          onClick={() => { if (at !== 0) go(-1); }}
          className="absolute start-2 top-1/2 z-10 -translate-y-1/2 rounded-full bg-black/40 text-white hover:bg-black/60 hover:text-white aria-disabled:opacity-0 aria-disabled:focus-visible:opacity-50"
        >
          <ChevronLeft className="rtl:-scale-x-100" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          data-testid="memory-next"
          aria-label={t('album.memories.next')}
          aria-disabled={isLast}
          onClick={() => { if (!isLast) go(1); }}
          className="absolute end-2 top-1/2 z-10 -translate-y-1/2 rounded-full bg-black/40 text-white hover:bg-black/60 hover:text-white aria-disabled:opacity-0 aria-disabled:focus-visible:opacity-50"
        >
          <ChevronRight className="rtl:-scale-x-100" />
        </Button>
      </>
    );
  }

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- role="dialog" arrives through the useDialog spread, which the rule cannot see; onKeyDown runs dialogKeyDown first
    <div
      {...dialog}
      ref={setPanel}
      onKeyDown={onKeyDown}
      aria-label={title}
      data-testid="memory-story"
      data-index={at}
      data-paused={halted ? 'true' : 'false'}
      className="fixed inset-0 z-[1000] flex flex-col bg-black text-white outline-none"
    >
      <div className="flex flex-col gap-3 px-4 pt-3 pb-2">
        <div className="flex gap-1" aria-hidden>
          {items.map((f, i) => (
            <div key={f.id} className="h-0.5 flex-1 overflow-hidden rounded-full bg-white/30">
              {i < at || (i === at && (reduced || isLast || isVideo)) ? (
                <div className="h-full w-full bg-white" />
              ) : i === at ? (
                <div
                  key={f.id}
                  data-testid="memory-progress-current"
                  className="memory-progress h-full bg-white"
                  style={{ animationDuration: `${MEMORY_PHOTO_MS}ms`, animationPlayState: halted ? 'paused' : 'running' }}
                />
              ) : null}
            </div>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <h2 className="min-w-0 flex-1 truncate text-sm font-semibold" dir="auto">{title}</h2>
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-white hover:bg-white/15 hover:text-white"
            aria-label={halted ? t('album.memories.play') : t('album.memories.pause')}
            aria-pressed={paused}
            onClick={() => setPaused((p) => !p)}
          >
            {halted ? <Play /> : <Pause />}
          </Button>
          <div className="relative">
            <Button
              ref={moreRef}
              variant="ghost"
              size="icon-sm"
              className="text-white hover:bg-white/15 hover:text-white"
              aria-label={t('album.memories.more')}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((o) => !o)}
            >
              <MoreHorizontal />
            </Button>
            {menuOpen && (
              <>
                <div className="fixed inset-0 z-[1001]" aria-hidden onClick={() => setMenuOpen(false)} />
                <Menu
                  onClose={() => setMenuOpen(false)}
                  returnFocusRef={moreRef}
                  initialFocus="first"
                  className="absolute end-0 top-full z-[1002] mt-1 min-w-56 rounded-lg bg-popover p-1 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none"
                >
                  {[
                    { label: t('album.memories.saveAsAlbum'), run: saveAsAlbum, disabled: items.length === 0 },
                    { label: t('album.memories.hideMemory'), run: hideMemory },
                    { label: t('album.memories.hidePhoto'), run: hidePhoto, disabled: !current },
                    { label: t('album.memories.hideDay'), run: hideDay, disabled: !current },
                  ].map((m) => (
                    <button
                      key={m.label}
                      type="button"
                      role="menuitem"
                      tabIndex={-1}
                      disabled={m.disabled}
                      onClick={() => void m.run()}
                      className="flex w-full items-center rounded-md px-2 py-1.5 text-start hover:bg-accent focus:bg-accent focus:outline-none disabled:opacity-50"
                    >
                      {m.label}
                    </button>
                  ))}
                </Menu>
              </>
            )}
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-white hover:bg-white/15 hover:text-white"
            aria-label={t('common.label.close')}
            onClick={onClose}
          >
            <X />
          </Button>
        </div>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center p-4">{stage}</div>
    </div>
  );
}
