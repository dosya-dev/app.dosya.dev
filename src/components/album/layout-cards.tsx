/**
 * The four album kinds as cards: a little preview, the name and a one-liner.
 * One radiogroup; the picked kind's longer line shows in a box underneath.
 * Used by New album and Change kind.
 */
import { useRef, type KeyboardEvent } from 'react';
import { BookOpen, Check, LayoutDashboard, LayoutGrid, Map as MapIcon, type LucideIcon } from 'lucide-react';
import { ALBUM_LAYOUTS, type AlbumLayout } from '@/lib/album-layout';
import { useT } from '@/lib/i18n';
import type { MessageKey } from '@/i18n/keys';

export const LAYOUT_ICON: Record<AlbumLayout, LucideIcon> = {
  gallery: LayoutGrid,
  trip: MapIcon,
  story: BookOpen,
  board: LayoutDashboard,
};

export const LAYOUT_NAME_KEY: Record<AlbumLayout, MessageKey> = {
  gallery: 'album.label.kindGallery',
  trip: 'album.label.kindTrip',
  story: 'album.label.kindStory',
  board: 'album.label.kindBoard',
};
const LINE_KEY: Record<AlbumLayout, MessageKey> = {
  gallery: 'album.description.kindGalleryLine',
  trip: 'album.description.kindTripLine',
  story: 'album.description.kindStoryLine',
  board: 'album.description.kindBoardLine',
};
const MORE_KEY: Record<AlbumLayout, MessageKey> = {
  gallery: 'album.description.kindGalleryMore',
  trip: 'album.description.kindTripMore',
  story: 'album.description.kindStoryMore',
  board: 'album.description.kindBoardMore',
};

// Plain coloured shapes stand in for photos, so the previews read in light and dark.
const PHOTO = ['bg-amber-300', 'bg-sky-300', 'bg-emerald-400', 'bg-violet-400', 'bg-rose-300', 'bg-sky-400', 'bg-lime-400', 'bg-orange-300', 'bg-indigo-300'];

function Preview({ layout }: { layout: AlbumLayout }) {
  if (layout === 'gallery') {
    return (
      <div className="absolute inset-2 grid grid-cols-3 grid-rows-3 gap-[3px]">
        {PHOTO.map((c, i) => <span key={i} className={`rounded-[3px] ${c}`} />)}
      </div>
    );
  }
  if (layout === 'trip') {
    return (
      <div className="absolute inset-2 flex flex-col gap-[3px]">
        <div className="relative flex-[1.4] overflow-hidden rounded bg-sky-200 dark:bg-sky-950">
          <span className="absolute -start-2 -top-3 h-8 w-12 rounded-full bg-emerald-200 dark:bg-emerald-900" />
          <span className="absolute -end-1 -top-4 h-9 w-14 rounded-full bg-emerald-200 dark:bg-emerald-900" />
          <svg viewBox="0 0 100 50" preserveAspectRatio="none" className="absolute inset-0 size-full">
            <polyline points="14,20 48,38 86,22" fill="none" stroke="#22c55e" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </svg>
          {[['14%', '40%'], ['48%', '76%'], ['86%', '44%']].map(([x, y]) => (
            // rtl-ok: map pin positions on a drawn preview, which does not mirror
            <span key={x} className="absolute -m-1 size-2 rounded-full bg-white ring-2 ring-green-700 dark:ring-green-500" style={{ left: x, top: y }} />
          ))}
        </div>
        <div className="grid flex-1 grid-cols-4 gap-[3px]">
          {PHOTO.slice(0, 4).map((c, i) => <span key={i} className={`rounded-[3px] ${c}`} />)}
        </div>
      </div>
    );
  }
  if (layout === 'story') {
    return (
      <div className="absolute inset-2 flex flex-col gap-[5px]">
        <span className="flex-[1.3] rounded bg-rose-300" />
        <span className="h-[5px] w-[46%] rounded-full bg-foreground/30" />
        <span className="h-1 w-[72%] rounded-full bg-foreground/15" />
        <span className="flex-1 rounded bg-amber-300" />
      </div>
    );
  }
  return (
    <div className="absolute inset-2 grid grid-cols-3 grid-rows-4 gap-[3px]">
      <span className="row-span-2 rounded-[3px] bg-amber-400" />
      <span className="rounded-[3px] bg-emerald-400" />
      <span className="row-span-3 rounded-[3px] bg-stone-300" />
      <span className="row-span-2 rounded-[3px] bg-slate-500" />
      <span className="row-span-2 rounded-[3px] bg-orange-500" />
      <span className="rounded-[3px] bg-orange-200" />
      <span className="rounded-[3px] bg-lime-500" />
    </div>
  );
}

export function LayoutCards({ value, onChange }: { value: AlbumLayout; onChange: (l: AlbumLayout) => void }) {
  const t = useT();
  const refs = useRef<Partial<Record<AlbumLayout, HTMLButtonElement | null>>>({});

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    let step = 0;
    if (e.key === 'ArrowDown' || e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) step = 1;
    else if (e.key === 'ArrowUp' || e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) step = -1;
    if (!step) return;
    e.preventDefault();
    const next = ALBUM_LAYOUTS[(i + step + ALBUM_LAYOUTS.length) % ALBUM_LAYOUTS.length];
    onChange(next);
    refs.current[next]?.focus();
  };

  return (
    <div className="flex flex-col gap-3">
      <div role="radiogroup" aria-label={t('album.label.albumKind')} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {ALBUM_LAYOUTS.map((l, i) => {
          const on = l === value;
          const Icon = LAYOUT_ICON[l];
          return (
            <button
              key={l}
              ref={(el) => { refs.current[l] = el; }}
              type="button"
              role="radio"
              aria-checked={on}
              data-layout={l}
              tabIndex={on ? 0 : -1}
              onClick={() => onChange(l)}
              onKeyDown={(e) => onKeyDown(e, i)}
              className={`flex flex-col gap-2.5 rounded-2xl bg-muted/60 p-2.5 text-start transition-colors outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-green-700 dark:focus-visible:ring-green-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
                on ? 'ring-2 ring-foreground' : 'ring-1 ring-border'
              }`}
            >
              <div aria-hidden="true" className="relative h-28 overflow-hidden rounded-[10px] bg-background">
                <Preview layout={l} />
                {on && (
                  <span className="absolute end-2 top-2 grid size-5.5 place-items-center rounded-full bg-foreground text-background">
                    <Check className="size-3.5" strokeWidth={3} />
                  </span>
                )}
              </div>
              <div className="flex flex-col gap-0.5 px-0.5 pb-0.5">
                <span className="flex items-center gap-1.5 text-[15px] font-semibold text-foreground">
                  <Icon className="size-4" aria-hidden="true" />
                  {t(LAYOUT_NAME_KEY[l])}
                </span>
                <span className="text-[12.5px] leading-snug text-muted-foreground">{t(LINE_KEY[l])}</span>
              </div>
            </button>
          );
        })}
      </div>
      <div className="flex flex-col gap-1 rounded-xl bg-muted px-4 py-3" aria-live="polite" data-testid="layout-more">
        <span className="text-xs font-semibold text-muted-foreground">{t(LAYOUT_NAME_KEY[value])}</span>
        <span className="text-[13.5px] leading-normal text-foreground/90">{t(MORE_KEY[value])}</span>
      </div>
    </div>
  );
}
