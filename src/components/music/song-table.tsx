/**
 * The song table of a playlist or album: # (or the track number), Title with
 * cover and artist, Album, Added by, Added, a heart and Time. The song that is
 * playing is lit green with an equaliser icon.
 *
 * Reordering: rows drag with the native HTML5 drag-and-drop (@dnd-kit is not a
 * web dependency), and the row menu has Move up / Move down for the keyboard
 * and for touch. Both end in onReorder with the whole list's ids in the new
 * order. The menu only exists for people who may reorder or remove.
 *
 * A row is a button-like element: Enter or Space plays from it; the heart and
 * the menu are their own buttons and stop the row from playing.
 */
import { useState, type DragEvent, type KeyboardEvent } from 'react';
import { AudioLines, Heart, MoreHorizontal } from 'lucide-react';
import { mmss } from '@dosya-dev/audio-player';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { ListCover } from '@/components/music/list-cover';
import { formatNumber, formatShortDate } from '@/lib/format-locale';
import { useT } from '@/lib/i18n';
import type { MusicItem } from '@/lib/music-api';

export interface SongTableProps {
  items: MusicItem[];
  currentFileId: string | null;
  canReorder: boolean;
  canRemove: boolean;
  showAddedBy: boolean;
  /** "index" numbers rows 1..n (playlists); "track" shows the tag's track number (albums). */
  numbering: 'index' | 'track';
  hiddenCount?: number;
  /** Display name for a user id (the "Added by" column). */
  nameOf?: (userId: string) => string | null;
  favourites?: ReadonlySet<string>;
  onFavourite?: (fileId: string) => void;
  onPlay: (index: number) => void;
  onRemove: (ids: string[]) => void;
  /** The whole list's file ids in their new order. */
  onReorder: (ids: string[]) => void;
}

/** What a song is called: its tag title, else its file name without the extension. */
export function songTitle(i: MusicItem): string {
  const title = i.meta?.title?.trim();
  return title || i.name.replace(/\.[^.]+$/, '');
}

const COLS = 'grid-cols-[2.25rem_minmax(0,1fr)_2rem_3.5rem] sm:grid-cols-[2.25rem_minmax(0,3fr)_minmax(0,2fr)_2rem_3.5rem] lg:grid-cols-[2.25rem_minmax(0,3fr)_minmax(0,2fr)_minmax(0,1.2fr)_5.5rem_2rem_3.5rem]';

/** `ids` with the item at `from` moved to `to`. */
export function moved(ids: string[], from: number, to: number): string[] {
  if (from === to || from < 0 || to < 0 || from >= ids.length || to >= ids.length) return ids;
  const next = ids.slice();
  const [x] = next.splice(from, 1);
  next.splice(to, 0, x);
  return next;
}

export function SongTable(props: SongTableProps) {
  const { items, currentFileId, canReorder, canRemove, showAddedBy, numbering, hiddenCount = 0, nameOf, favourites, onFavourite, onPlay, onRemove, onReorder } = props;
  const t = useT();
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const ids = items.map((i) => i.file_id);
  const hasMenu = canReorder || canRemove;

  const onRowKey = (e: KeyboardEvent<HTMLElement>, index: number) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPlay(index); }
  };
  const onDrop = (e: DragEvent, to: number) => {
    e.preventDefault();
    const from = dragFrom;
    setDragFrom(null); setDragOver(null);
    if (from !== null && from !== to) onReorder(moved(ids, from, to));
  };

  return (
    <div role="table" aria-label={t('music.label.songs')} aria-rowcount={items.length + 1} className="flex flex-col" data-testid="song-table">
      <div role="row" className={`grid ${COLS} items-center gap-3 border-b px-3 py-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase`}>
        <span role="columnheader" className="text-center">{t('music.label.numberColumn')}</span>
        <span role="columnheader">{t('music.label.titleColumn')}</span>
        <span role="columnheader" className="hidden sm:block">{t('music.label.albumColumn')}</span>
        <span role="columnheader" className="hidden lg:block">{showAddedBy ? t('music.label.addedByColumn') : ''}</span>
        <span role="columnheader" className="hidden lg:block">{t('music.label.addedColumn')}</span>
        <span role="columnheader" className="sr-only">{t('music.accessibility.addToFavourites')}</span>
        <span role="columnheader" className="text-end">{t('music.label.timeColumn')}</span>
      </div>
      {items.map((item, index) => {
        const current = item.file_id === currentFileId;
        const title = songTitle(item);
        const fav = favourites?.has(item.file_id) ?? false;
        const num = numbering === 'track' && item.meta?.track_no ? item.meta.track_no : index + 1;
        return (
          <div
            key={item.file_id}
            role="row"
            tabIndex={0}
            data-song-row={item.file_id}
            data-current={current ? 'true' : undefined}
            aria-label={t('music.accessibility.playSongTitle', { title })}
            draggable={canReorder || undefined}
            onClick={() => onPlay(index)}
            onKeyDown={(e) => onRowKey(e, index)}
            onDragStart={canReorder ? (e) => { setDragFrom(index); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', item.file_id); } : undefined}
            onDragOver={canReorder ? (e) => { if (dragFrom === null) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (dragOver !== index) setDragOver(index); } : undefined}
            onDrop={canReorder ? (e) => onDrop(e, index) : undefined}
            onDragEnd={canReorder ? () => { setDragFrom(null); setDragOver(null); } : undefined}
            className={`grid ${COLS} cursor-default items-center gap-3 rounded-lg px-3 py-1.5 text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring ${
              current ? 'bg-green-500/10 text-green-700 dark:text-green-300' : ''
            } ${dragFrom === index ? 'opacity-40' : ''} ${dragOver === index && dragFrom !== null && dragFrom !== index ? 'shadow-[inset_0_2px_0_0_var(--color-green-500)]' : ''}`}
          >
            <span role="cell" className="flex justify-center text-xs tabular-nums text-muted-foreground">
              {current ? (
                <>
                  <AudioLines className="size-4 text-green-700 dark:text-green-400" aria-hidden="true" />
                  <span className="sr-only">{t('music.accessibility.currentlyPlaying')}</span>
                </>
              ) : formatNumber(num)}
            </span>
            <span role="cell" className="flex min-w-0 items-center gap-3">
              <ListCover fileIds={[item.file_id]} size="row" kind="album" />
              <span className="flex min-w-0 flex-col">
                <span className={`truncate font-medium ${current ? '' : 'text-foreground'}`} dir="auto">{title}</span>
                {item.meta?.artist && <span className="truncate text-xs text-muted-foreground" dir="auto">{item.meta.artist}</span>}
              </span>
            </span>
            <span role="cell" className="hidden min-w-0 truncate text-muted-foreground sm:block" dir="auto">{item.meta?.album ?? ''}</span>
            <span role="cell" className="hidden min-w-0 truncate text-muted-foreground lg:block">{showAddedBy ? (nameOf?.(item.added_by) ?? '') : ''}</span>
            <span role="cell" className="hidden text-muted-foreground tabular-nums lg:block">{formatShortDate(item.added_at)}</span>
            <span role="cell" className="flex justify-center">
              {onFavourite && (
                <button
                  type="button"
                  aria-label={fav ? t('music.accessibility.removeFromFavourites') : t('music.accessibility.addToFavourites')}
                  aria-pressed={fav}
                  onClick={(e) => { e.stopPropagation(); onFavourite(item.file_id); }}
                  onKeyDown={(e) => e.stopPropagation()}
                  className="rounded-full p-1 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <Heart className={`size-4 ${fav ? 'fill-green-700 text-green-700 dark:fill-green-400 dark:text-green-400' : ''}`} aria-hidden="true" />
                </button>
              )}
            </span>
            <span role="cell" className="flex items-center justify-end gap-1 text-xs tabular-nums text-muted-foreground">
              {item.meta?.duration_ms ? mmss(item.meta.duration_ms / 1000) : ''}
              {hasMenu && (
                <span role="presentation" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={<Button variant="ghost" size="icon-xs" aria-label={t('common.accessibility.actionsForName', { name: title })} data-row-menu />}
                    >
                      <MoreHorizontal className="size-4" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {canReorder && (
                        <>
                          <DropdownMenuItem disabled={index === 0} onClick={() => onReorder(moved(ids, index, index - 1))}>{t('music.action.moveUp')}</DropdownMenuItem>
                          <DropdownMenuItem disabled={index === items.length - 1} onClick={() => onReorder(moved(ids, index, index + 1))}>{t('music.action.moveDown')}</DropdownMenuItem>
                        </>
                      )}
                      {canReorder && canRemove && <DropdownMenuSeparator />}
                      {canRemove && <DropdownMenuItem variant="destructive" onClick={() => onRemove([item.file_id])}>{t('music.action.removeFromPlaylist')}</DropdownMenuItem>}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </span>
              )}
            </span>
          </div>
        );
      })}
      {hiddenCount > 0 && (
        <p className="px-3 pt-3 text-xs text-muted-foreground" data-testid="hidden-songs">{t('music.label.countHiddenSongs', { count: hiddenCount })}</p>
      )}
    </div>
  );
}
