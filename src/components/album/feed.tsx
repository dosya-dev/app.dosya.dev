/**
 * What the Photos and Archive pages share: one library feed drawn as the
 * day-grouped Timeline with the year rail, selection with its floating bar,
 * the Add to album dialog, favourites and the file viewer. The page decides
 * the feed (kind, archived, filter) and what the archive action is.
 *
 * Archived or unarchived photos leave the list at once (hidden locally)
 * while the library refetches behind them, so the grid never shows a photo
 * that is no longer in this view.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Archive, ArchiveRestore, ImagePlus, Loader2, RefreshCw, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { FileViewer } from '@/components/file-viewer';
import { Timeline, type TimelineKind } from '@/components/album/timeline';
import { YearBar, useJumpToMonth, useVisibleMonth } from '@/components/album/year-bar';
import { SelectionBar } from '@/components/album/selection-bar';
import { AddToAlbumDialog } from '@/components/album/add-to-album-dialog';
import { useLibrary } from '@/hooks/use-library';
import { useArchivePhotos, useUnarchivePhotos } from '@/hooks/use-albums';
import { useFavouriteFiles } from '@/hooks/use-favourite-files';
import { useFileContextActions } from '@/hooks/use-file-context-actions';
import { useT } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { KIND_COPY, copyKind, type LibraryFilter, type LibraryItem, type MonthGroup } from '@/lib/library-request';
import { useWorkspace } from '@/stores/workspace';

export interface AlbumFeedProps {
  kind: TimelineKind;
  archived: 'exclude' | 'only';
  filter?: LibraryFilter;
  /** Archive on the Photos page, Unarchive on the Archive page. */
  mode: 'archive' | 'unarchive';
  /** Drawn when the feed is empty (after loading). */
  empty: ReactNode;
  /** Reports the feed's total once known, for the page header. */
  onTotal?: (total: number) => void;
}

const SKELETON_TILES = 18;

/** Keyed by workspace and feed, so selection, viewer and hidden rows never carry over to another one. */
export function AlbumFeed(props: AlbumFeedProps) {
  const wsId = useWorkspace((s) => s.activeId);
  return <Feed key={`${wsId}|${props.kind}|${props.archived}|${props.filter ?? ''}`} wsId={wsId} {...props} />;
}

function Feed({ wsId, kind, archived, filter, mode, empty, onTotal }: AlbumFeedProps & { wsId: string }) {
  const t = useT();
  const lib = useLibrary(wsId ? { workspaceId: wsId, kind, sort: 'taken_desc', q: '', archived, ...(filter ? { filter } : {}) } : null);
  const favourites = useFavouriteFiles();
  const archive = useArchivePhotos();
  const unarchive = useUnarchivePhotos();

  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [gone, setGone] = useState<Set<string>>(() => new Set());
  const [viewing, setViewing] = useState<LibraryItem | null>(null);
  /** The photos the Add to album dialog is for: the selection, or the one a right click was on. */
  const [dialogIds, setDialogIds] = useState<string[] | null>(null);

  const months: MonthGroup[] = useMemo(() => {
    if (gone.size === 0) return lib.months;
    return lib.months
      .map((m) => ({ ...m, files: m.files.filter((f) => !gone.has(f.id)), count: Math.max(0, m.count - m.files.filter((f) => gone.has(f.id)).length) }))
      .filter((m) => m.files.length > 0);
  }, [lib.months, gone]);
  const files = useMemo(() => months.flatMap((m) => m.files), [months]);
  const total = Math.max(0, lib.total - (lib.files.length - files.length));

  useEffect(() => { if (!lib.isLoading) onTotal?.(total); }, [total, lib.isLoading, onTotal]);

  const counts = lib.isPlaceholder ? {} : lib.counts;
  const monthKeys = useMemo(() => months.map((m) => m.key), [months]);
  const jump = useJumpToMonth({ monthKeys, hasMore: lib.hasMore, isLoadingMore: lib.isLoadingMore, loadMore: lib.loadMore });
  const visibleMonth = useVisibleMonth(monthKeys);

  const toggle = useCallback((id: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  }), []);
  const selectMany = useCallback((ids: string[]) => setSelected((prev) => new Set([...prev, ...ids])), []);
  const clear = useCallback(() => setSelected(new Set()), []);

  const ids = [...selected];
  const busy = archive.isPending || unarchive.isPending;
  const archiveToggle = (fileIds: string[]) => {
    const m = mode === 'archive' ? archive : unarchive;
    m.mutate({ fileIds }, {
      onSuccess: () => {
        setGone((prev) => new Set([...prev, ...fileIds]));
        setSelected((prev) => new Set([...prev].filter((x) => !fileIds.includes(x))));
      },
      onError: () => toast.error(t('common.error.somethingWentWrong')),
    });
  };
  const onArchiveToggle = () => archiveToggle(ids);
  const onFavouriteSelected = () => {
    favourites.add(ids).then(clear, () => toast.error(t('common.error.somethingWentWrong'), t('files.error.couldNotUpdateFavourites')));
  };
  const onFavourite = (id: string) => {
    favourites.toggle(id).catch(() => toast.error(t('common.error.somethingWentWrong'), t('files.error.couldNotUpdateFavourites')));
  };
  const onOpen = (f: LibraryItem) => {
    // A locked file opens from Files, where its unlock prompt lives.
    if (f.lock_mode === 'full_lock') return;
    setViewing(f);
  };

  // The Files right-click menu, plus this page's own actions. Those act on the
  // selection when the tile is part of it, like the selection bar.
  const menu = useFileContextActions({
    files,
    canLock: lib.canLock,
    canHide: lib.canHide,
    onView: onOpen,
    onGone: (gIds) => {
      setGone((prev) => new Set([...prev, ...gIds]));
      setSelected((prev) => new Set([...prev].filter((x) => !gIds.includes(x))));
    },
    extraItems: (f) => {
      const targets = selected.has(f.id) ? [...selected] : [f.id];
      return [
        { label: t('album.action.addToAlbum'), icon: <ImagePlus />, onClick: () => setDialogIds(targets) },
        mode === 'archive'
          ? { label: t('album.action.archive'), icon: <Archive />, disabled: busy, onClick: () => archiveToggle(targets) }
          : { label: t('album.action.unarchive'), icon: <ArchiveRestore />, disabled: busy, onClick: () => archiveToggle(targets) },
      ];
    },
  });

  // Infinite scroll: the sentinel under the grid loads the next page as it nears the viewport.
  const sentinel = useRef<HTMLDivElement | null>(null);
  const { hasMore, isLoadingMore, loadMore } = lib;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasMore || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting) && !isLoadingMore) loadMore(); }, { rootMargin: '800px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, isLoadingMore, loadMore]);

  let body: ReactNode;
  if (lib.error && months.length === 0) {
    body = (
      <div className="flex flex-col items-center justify-center py-20 text-center">
        <AlertCircle className="mb-4 size-12 text-destructive/40" />
        <p className="mb-1 text-sm font-medium">{t('files.error.couldNotLoadYourCopynounplural', { copyNounPlural: KIND_COPY[copyKind(kind)].nounPlural })}</p>
        <p dir="auto" className="mb-3 max-w-80 text-xs text-muted-foreground">{lib.error}</p>
        <Button variant="outline" size="sm" onClick={lib.refresh}><RefreshCw className="size-3" /> {t('common.action.tryAgain')}</Button>
      </div>
    );
  } else if (lib.isLoading && months.length === 0) {
    body = (
      <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-1 sm:grid-cols-[repeat(auto-fill,minmax(168px,1fr))]" aria-busy="true">
        {Array.from({ length: SKELETON_TILES }, (_, i) => <Skeleton key={i} className={kind === 'videos' ? 'aspect-video rounded-md' : 'aspect-square rounded-md'} />)}
      </div>
    );
  } else if (months.length === 0) {
    body = empty;
  } else {
    body = (
      <div className={`grid gap-4 ${Object.keys(counts).length > 0 ? 'md:grid-cols-[minmax(0,1fr)_auto]' : ''}`}>
        <div className={lib.isPlaceholder ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
          <Timeline
            months={months}
            kind={kind}
            selected={selected}
            favourites={favourites.ids}
            activeId={viewing?.id ?? null}
            onOpen={onOpen}
            onToggleSelect={toggle}
            onSelectMany={selectMany}
            onFavourite={onFavourite}
            onContextMenu={menu.onContextMenu}
          />
          <div ref={sentinel} className="flex justify-center pt-8 pb-2">
            {lib.hasMore && (
              <Button variant="outline" size="sm" disabled={lib.isLoadingMore} onClick={lib.loadMore}>
                {lib.isLoadingMore ? <><Loader2 className="size-3.5 animate-spin" /> {t('common.status.loading.loading2')}</> : t('common.action.loadMore')}
              </Button>
            )}
          </div>
        </div>
        <YearBar counts={counts} kind={kind} current={visibleMonth} onJump={jump} />
      </div>
    );
  }

  return (
    <>
      {body}
      <SelectionBar
        count={selected.size}
        mode={mode}
        busy={busy}
        onAddToAlbum={() => setDialogIds(ids)}
        onArchiveToggle={onArchiveToggle}
        onFavourite={onFavouriteSelected}
        onClear={clear}
      />
      <AddToAlbumDialog open={dialogIds !== null} fileIds={dialogIds ?? []} onOpenChange={(o) => { if (!o) setDialogIds(null); }} onDone={clear} />
      {menu.element}
      {viewing && (
        <FileViewer
          file={viewing}
          files={files}
          workspaceId={wsId}
          onClose={() => setViewing(null)}
          onNavigate={(f) => setViewing(f as LibraryItem)}
          onRefresh={lib.refresh}
          archiveMode={mode}
          actions={{ isFavourite: favourites.ids.has(viewing.id), onToggleFavourite: (f) => onFavourite(f.id) }}
        />
      )}
    </>
  );
}

