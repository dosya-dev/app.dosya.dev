// An album drawn as a Story: a cover hero (the album's cover, else its first
// photo) with the Story badge, title and "dates · N photos" over it, then a
// 760px column, one section per day: a small date heading, the day's caption,
// one large photo and the rest two per row. Days are UTC days (storyDayKey),
// the same key the API files captions under, so a caption never moves between
// days with the viewer's zone. Owners and editors write the caption in place.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { AlertCircle, BookOpen, Images, Loader2 } from 'lucide-react';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { FilePreviewImage } from '@/components/file-preview-image';
import { PhotoTile, VideoCard } from '@/components/library/library-view';
import { useAlbumCaptions, useSetAlbumCaption } from '@/hooks/use-albums';
import type { AlbumRow } from '@/lib/album-api';
import { storyDayKey } from '@/lib/album-layout';
import { formatDateWith } from '@/lib/format-locale';
import { useT } from '@/lib/i18n';
import { KIND_COPY, isVideoItem, plural, type LibraryItem } from '@/lib/library-request';
import type { AlbumBodyProps } from './types';

export type StoryBodyProps = AlbumBodyProps & { album: AlbumRow; canEdit: boolean };

const CAPTION_MAX = 280;

interface StoryDay { key: string; takenAt: number; files: LibraryItem[] }

/** The loaded photos as days, in the order they come (a day appears once, where its first photo is). */
function storyDays(files: LibraryItem[]): StoryDay[] {
  const byDay = new Map<string, StoryDay>();
  for (const f of files) {
    const key = storyDayKey(f.taken_at);
    const d = byDay.get(key);
    if (d) d.files.push(f); else byDay.set(key, { key, takenAt: f.taken_at, files: [f] });
  }
  return [...byDay.values()];
}

function DayCaption({ albumId, day, caption, canEdit }: { albumId: string; day: string; caption: string | undefined; canEdit: boolean }) {
  const t = useT();
  const set = useSetAlbumCaption();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  // One save per edit: Enter saves, and the blur that follows must not save again.
  const settled = useRef(true);

  const open = () => { settled.current = false; setDraft(caption ?? ''); setEditing(true); };
  const finish = (save: boolean) => {
    if (settled.current) return;
    settled.current = true;
    setEditing(false);
    const next = draft.trim();
    if (!save || next === (caption ?? '')) return;
    set.mutate({ albumId, day, caption: next }, { onError: () => toast.error(t('common.error.somethingWentWrong')) });
  };
  const onKey = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      // An IME is still composing: this Enter confirms a candidate, not the caption.
      if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
 e.preventDefault();
      finish(true);
    }
    else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  };

  if (editing) {
    return (
      <textarea
        data-story-caption-input
        aria-label={t('album.label.addACaption')}
        autoFocus
        rows={2}
        value={draft}
        maxLength={CAPTION_MAX}
        dir="auto"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKey}
        onBlur={() => finish(true)}
        className="w-full resize-none rounded-lg border border-input bg-background px-3 py-2 text-[22px] leading-snug font-medium tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
    );
  }
  if (!canEdit) {
    return caption ? <p dir="auto" className="text-[22px] leading-snug font-medium tracking-tight whitespace-pre-line">{caption}</p> : null;
  }
  return (
    <button
      type="button"
      data-story-caption-button
      onClick={open}
      dir="auto"
      className={`rounded-lg text-start text-[22px] leading-snug font-medium tracking-tight whitespace-pre-line hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring ${caption ? '' : 'text-muted-foreground/70'}`}
    >
      {caption || t('album.label.addACaption')}
    </button>
  );
}

export function StoryBody({
  albumId, album, canEdit, items, selected, selectable, favourites, activeId, onOpen, onToggleSelect, onSelectMany: _onSelectMany, onFavourite, onContextMenu, onFilesChange,
}: StoryBodyProps) {
  const t = useT();
  const captions = useAlbumCaptions(albumId);
  const captionOf = useMemo(() => new Map((captions.data ?? []).map((c) => [c.day, c.caption])), [captions.data]);

  const loaded = useMemo(() => items.months.flatMap((m) => m.files), [items.months]);
  const days = useMemo(() => storyDays(loaded), [loaded]);
  // What the viewer and the right-click menu walk: the days as drawn.
  const files = useMemo(() => days.flatMap((d) => d.files), [days]);
  useEffect(() => { onFilesChange?.(files); }, [files, onFilesChange]);

  const sentinel = useRef<HTMLDivElement | null>(null);
  const { hasMore, isLoadingMore, loadMore } = items;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasMore || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting) && !isLoadingMore) loadMore(); }, { rootMargin: '800px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, isLoadingMore, loadMore]);

  if (items.error && items.months.length === 0) {
    return (
      <div className="flex flex-col items-center py-20 text-center">
        <AlertCircle className="mb-4 size-12 text-destructive/40" />
        <p dir="auto" className="mb-3 max-w-80 text-sm text-muted-foreground">{items.error}</p>
        <Button variant="outline" size="sm" onClick={items.refresh}>{t('common.action.tryAgain')}</Button>
      </div>
    );
  }
  if (items.isLoading && items.months.length === 0) {
    return (
      <div className="flex flex-col gap-8" aria-busy="true">
        <Skeleton className="h-[380px] w-full rounded-3xl" />
        <Skeleton className="mx-auto h-72 w-full max-w-[760px] rounded-2xl" />
      </div>
    );
  }
  if (items.months.length === 0) return <EmptyState icon={Images} title={KIND_COPY.photos.emptyTitle} />;

  const anySelected = selectable && selected.size > 0;
  const tile = (f: LibraryItem) => {
    const Tile = isVideoItem(f) ? VideoCard : PhotoTile;
    return (
      <Tile
        key={f.id}
        file={f}
        selected={selected.has(f.id)}
        anySelected={anySelected}
        active={activeId === f.id}
        isFavourite={favourites.has(f.id)}
        unlockToken={null}
        onOpen={() => onOpen(f)}
        onToggle={selectable ? () => onToggleSelect(f.id) : () => {}}
        onFavourite={() => onFavourite(f.id)}
        onContextMenu={(e) => onContextMenu(e, f)}
      />
    );
  };

  const heroFile = loaded.find((f) => !isVideoItem(f)) ?? loaded[0];
  // Hero: the album's cover, else its first photo. The range spans the loaded photos.
  const cover = album.cover_file_id ? { id: album.cover_file_id, name: 'cover.jpg', version: undefined as number | undefined } : { id: heroFile.id, name: heroFile.name, version: heroFile.current_version };
  const stamps = loaded.map((f) => f.taken_at);
  const from = Math.min(...stamps);
  const to = Math.max(...stamps);
  const monthYear = (s: number) => formatDateWith(s, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const range = monthYear(from) === monthYear(to) ? monthYear(from) : `${monthYear(from)} – ${monthYear(to)}`;
  const total = items.isPlaceholder ? 0 : Object.values(items.counts).reduce((a, b) => a + b, 0);

  return (
    <div className={`flex flex-col gap-8 ${items.isPlaceholder ? 'opacity-60' : ''}`} data-testid="story-body">
      <div data-story-hero className="relative h-[380px] overflow-hidden rounded-3xl bg-muted">
        <FilePreviewImage
          fileId={cover.id}
          fileName={cover.name}
          version={cover.version}
          size={1600}
          className="absolute inset-0 size-full object-cover"
          fallback={<Images className="m-auto mt-40 size-10 text-muted-foreground" />}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-transparent from-45% to-black/70" />
        <div className="absolute inset-x-6 bottom-6 flex flex-col gap-2 text-white sm:inset-x-9 sm:bottom-8">
          <span className="inline-flex h-6 items-center gap-1.5 self-start rounded-full border border-white/15 bg-neutral-900/70 ps-2 pe-2.5 text-xs font-semibold">
            <BookOpen className="size-3.5" aria-hidden="true" />{t('album.label.kindStory')}
          </span>
          <h1 dir="auto" className="text-3xl leading-[1.02] font-bold tracking-tight sm:text-5xl">{album.title}</h1>
          <p className="text-[15px] text-white/85">{range} · {plural('media', total || loaded.length)}</p>
        </div>
      </div>

      <div className="mx-auto flex w-full max-w-[760px] flex-col gap-8">
        {days.map((d) => {
          const [large, ...rest] = d.files;
          return (
            <section key={d.key} data-story-day={d.key} className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <h3 className="text-[13px] font-semibold tracking-wide text-muted-foreground">
                  {formatDateWith(d.takenAt, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}
                </h3>
                <DayCaption albumId={albumId} day={d.key} caption={captionOf.get(d.key)} canEdit={canEdit} />
              </div>
              <div data-story-large className="[&>div]:aspect-[3/2] [&>div]:rounded-2xl">{tile(large)}</div>
              {rest.length > 0 && <div data-story-rest className="grid grid-cols-2 gap-2 [&>div]:rounded-xl">{rest.map(tile)}</div>}
            </section>
          );
        })}
        <div ref={sentinel} className="flex justify-center pt-2 pb-2">
          {items.hasMore && (
            <Button variant="outline" size="sm" disabled={items.isLoadingMore} onClick={items.loadMore}>
              {items.isLoadingMore && <Loader2 className="size-3.5 animate-spin" />} {t('common.action.loadMore')}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
