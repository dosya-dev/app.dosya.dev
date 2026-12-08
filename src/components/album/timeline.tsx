/**
 * Album's Photos timeline: month sections (the server's groups, with the
 * month's full count) and, inside each, one block per day the photos were
 * taken, newest first as the feed is sorted. Tiles are the Library's own
 * PhotoTile and VideoCard, so selection, favourites, keyboard and locked
 * files behave exactly as they do in Files.
 *
 * Days are built here, from `taken_at`, under the same zone rule as the tile
 * caption (takenIsWallClockOf): a camera wall clock is read in UTC (its own
 * digits), a real instant in the viewer's zone. That is also how the server
 * put the item in its month, so a day never lands under the wrong month.
 */
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import { PhotoTile, VideoCard } from '@/components/library/library-view';
import { formatDateWith } from '@/lib/format-locale';
import { useT } from '@/lib/i18n';
import { isVideoItem, plural, takenIsWallClockOf, type LibraryItem, type MonthGroup } from '@/lib/library-request';

/** `media` is the mixed feed (Photos > All, album items): photo tiles and video cards side by side. */
export type TimelineKind = 'photos' | 'videos' | 'media';

export interface DayGroup {
  /** YYYY-MM-DD in the item's zone (see the file note). */
  key: string;
  /** "Sat, Jun 14, 2025" in the app's language. */
  label: string;
  files: LibraryItem[];
}

function dayKeyOf(file: LibraryItem, kind: TimelineKind): { key: string; utc: boolean } {
  const utc = takenIsWallClockOf(file, kind);
  const d = new Date(file.taken_at * 1000);
  const y = utc ? d.getUTCFullYear() : d.getFullYear();
  const m = (utc ? d.getUTCMonth() : d.getMonth()) + 1;
  const day = utc ? d.getUTCDate() : d.getDate();
  return { key: `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`, utc };
}

/** Consecutive items taken on the same day, in feed order. Pure, so it is unit tested. */
export function groupByDay(files: LibraryItem[], kind: TimelineKind): DayGroup[] {
  const days: DayGroup[] = [];
  for (const f of files) {
    const { key, utc } = dayKeyOf(f, kind);
    const last = days[days.length - 1];
    if (last && last.key === key) { last.files.push(f); continue; }
    const label = formatDateWith(f.taken_at, {
      weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', ...(utc ? { timeZone: 'UTC' } : {}),
    });
    days.push({ key, label, files: [f] });
  }
  return days;
}

const PHOTO_GRID = 'grid gap-1 grid-cols-[repeat(auto-fill,minmax(132px,1fr))] sm:grid-cols-[repeat(auto-fill,minmax(168px,1fr))]';
const GRID: Record<TimelineKind, string> = {
  photos: PHOTO_GRID,
  videos: 'grid gap-1.5 grid-cols-[repeat(auto-fill,minmax(200px,1fr))] sm:grid-cols-[repeat(auto-fill,minmax(260px,1fr))]',
  // A video card in the square photo grid is drawn square too, so rows stay even.
  media: `${PHOTO_GRID} [&>[data-kind=video]]:aspect-square`,
};

/** The tile for one item: the videos feed is all cards; anywhere else a video row still gets its card. */
function tileFor(file: LibraryItem, kind: TimelineKind) {
  return kind === 'videos' || isVideoItem(file) ? VideoCard : PhotoTile;
}

export interface TimelineProps {
  /** The merged library pages' month groups (mergeLibraryPages). */
  months: MonthGroup[];
  kind: TimelineKind;
  selected: Set<string>;
  favourites: Set<string>;
  activeId: string | null;
  /** False: tiles only open, never select (no selection bar on the page). */
  selectable?: boolean;
  onOpen: (file: LibraryItem) => void;
  onToggleSelect: (id: string) => void;
  onSelectMany: (ids: string[]) => void;
  onFavourite: (id: string) => void;
  /** The Files right-click menu (hooks/use-file-context-actions); without it the browser's own menu shows. */
  onContextMenu?: (e: ReactMouseEvent, file: LibraryItem) => void;
  /** A small label on a tile (Album search marks archived photos); none when it answers null. */
  badgeFor?: (file: LibraryItem) => ReactNode;
}

const noop = () => {};

export function Timeline({ months, kind, selected, favourites, activeId, selectable = true, onOpen, onToggleSelect, onSelectMany, onFavourite, onContextMenu, badgeFor }: TimelineProps) {
  const t = useT();
  const anySelected = selectable && selected.size > 0;
  return (
    <div className="flex flex-col gap-8" data-testid="album-timeline">
      {months.map((m) => (
        <section key={m.key} data-month={m.key} aria-labelledby={`album-month-${m.key}`} className="flex flex-col gap-5 scroll-mt-4">
          <div className="flex items-baseline gap-3">
            <h2 id={`album-month-${m.key}`} className="flex items-center gap-2.5 text-2xl font-bold tracking-tight">
              {m.marker && (
                <span data-marker className="grid size-7 shrink-0 place-items-center rounded-full bg-foreground text-[13px] font-bold text-background tabular-nums">{m.marker}</span>
              )}
              {m.label}
            </h2>
            <span className="text-xs text-muted-foreground tabular-nums">{plural(kind, m.count)}</span>
          </div>
          {groupByDay(m.files, kind).map((d) => {
            const ids = d.files.filter((f) => f.lock_mode !== 'full_lock').map((f) => f.id);
            return (
              <div key={d.key} data-day={d.key} className="group/day flex flex-col gap-2.5">
                <div className="flex items-baseline gap-2.5">
                  <h3 className="text-[15px] font-semibold">{d.label}</h3>
                  <span className="text-xs text-muted-foreground tabular-nums">{plural(kind, d.files.length)}</span>
                  {selectable && ids.length > 0 && (
                    <button
                      type="button"
                      className="ms-auto text-[11px] text-muted-foreground rounded px-1.5 py-0.5 opacity-0 group-hover/day:opacity-100 focus-visible:opacity-100 hover:bg-muted hover:text-foreground transition-opacity"
                      onClick={() => onSelectMany(ids)}
                    >
                      {t('common.action.selectAll')}
                    </button>
                  )}
                </div>
                <div className={GRID[kind]}>
                  {d.files.map((f) => {
                    const Tile = tileFor(f, kind);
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
                      onToggle={selectable ? () => onToggleSelect(f.id) : noop}
                      onFavourite={() => onFavourite(f.id)}
                      onContextMenu={onContextMenu ? (e: ReactMouseEvent) => onContextMenu(e, f) : noop}
                      badge={badgeFor?.(f)}
                    />
                    );
                  })}
                </div>
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}
