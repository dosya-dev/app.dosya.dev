/**
 * The floating bar over the timeline while photos are selected: how many,
 * then Add to album, Archive (Photos) or Unarchive (Archive), Favourite,
 * and a way out. Presentational; the page owns the selection and the calls.
 */
import { Archive, ArchiveRestore, ImagePlus, Loader2, Star, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useT } from '@/lib/i18n';

export interface SelectionBarProps {
  count: number;
  /** Which archive action this page offers. */
  mode: 'archive' | 'unarchive';
  busy?: boolean;
  onAddToAlbum: () => void;
  onArchiveToggle: () => void;
  onFavourite: () => void;
  onClear: () => void;
}

export function SelectionBar({ count, mode, busy = false, onAddToAlbum, onArchiveToggle, onFavourite, onClear }: SelectionBarProps) {
  const t = useT();
  if (count === 0) return null;
  return (
    <div className="pointer-events-none sticky bottom-4 z-30 flex justify-center px-4" data-testid="album-selection-bar">
      <div
        role="toolbar"
        aria-label={t('common.label.totalselectedSelected', { totalSelected: count })}
        className="pointer-events-auto flex items-center gap-1 rounded-full border bg-popover/95 p-1.5 ps-4 text-sm shadow-lg backdrop-blur-md animate-in fade-in-0 slide-in-from-bottom-2 duration-150 motion-reduce:animate-none"
      >
        <span className="me-2 font-semibold tabular-nums whitespace-nowrap">{t('common.label.totalselectedSelected', { totalSelected: count })}</span>
        <Button variant="ghost" size="sm" className="rounded-full" disabled={busy} onClick={onAddToAlbum} aria-label={t('album.action.addToAlbum')}>
          <ImagePlus className="size-4" /> <span className="hidden sm:inline">{t('album.action.addToAlbum')}</span>
        </Button>
        <Button variant="ghost" size="sm" className="rounded-full" disabled={busy} onClick={onArchiveToggle} data-action={mode} aria-label={mode === 'archive' ? t('album.action.archive') : t('album.action.unarchive')}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : mode === 'archive' ? <Archive className="size-4" /> : <ArchiveRestore className="size-4" />}
          <span className="hidden sm:inline">{mode === 'archive' ? t('album.action.archive') : t('album.action.unarchive')}</span>
        </Button>
        <Button variant="ghost" size="sm" className="rounded-full" disabled={busy} onClick={onFavourite} aria-label={t('common.label.addToFavourites')}>
          <Star className="size-4" /> <span className="hidden sm:inline">{t('common.label.addToFavourites')}</span>
        </Button>
        <Button variant="ghost" size="icon-sm" className="rounded-full" onClick={onClear} aria-label={t('common.action.clear')} title={t('common.action.clear')}>
          <X className="size-4" />
        </Button>
      </div>
    </div>
  );
}
