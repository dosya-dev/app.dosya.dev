/**
 * Add songs to a playlist: a search over the workspace's audio (the same
 * list Files holds, read through the Music library) with tick boxes, and one
 * button that adds the ticked songs as pointers. Nothing is moved or copied.
 * Songs already in the playlist are marked and cannot be ticked. "Select all"
 * ticks every song of the current search that is not in the list, reading the
 * pages not shown yet, up to the list's song limit.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Loader2, Minus, Music, Search } from 'lucide-react';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { apiErrorMessage } from '@/api/client';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useAddMusicItems, useMusicLibrary } from '@/hooks/use-music';
import { getLibrary, ListFullError, type LibrarySong } from '@/lib/music-api';
import { useT } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { useWorkspace } from '@/stores/workspace';
import { mmss } from '@dosya-dev/audio-player';
import { ListCover } from './list-cover';
import { readRemainingSongs, selectAllModel } from './select-all';

export interface AddSongsDialogProps {
  open: boolean;
  /** The list to add to. Not needed when `onPicked` takes the songs instead. */
  listId?: string;
  /** Hand the ticked songs to the caller (a list that does not exist yet) instead of adding them. */
  onPicked?: (songs: LibrarySong[]) => void;
  /** Songs already in the list. */
  existingIds: ReadonlySet<string>;
  onOpenChange: (open: boolean) => void;
}

export function AddSongsDialog(props: AddSongsDialogProps) {
  // Mounted only while open: nothing is fetched behind a closed dialog and the selection starts empty.
  return props.open ? <Picker {...props} /> : null;
}

function Picker({ listId, onPicked, existingIds, onOpenChange }: AddSongsDialogProps) {
  const t = useT();
  const [query, setQuery] = useState('');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const add = useAddMusicItems();
  // Every song ticked so far, so a tick survives a new search.
  const seen = useRef(new Map<string, LibrarySong>());

  useEffect(() => {
    const id = setTimeout(() => setQ(query.trim()), 250);
    return () => clearTimeout(id);
  }, [query]);

  const ws = useWorkspace((s) => s.activeId);
  const lib = useMusicLibrary({ view: 'songs', ...(q ? { q } : {}), limit: 200 });
  const songs = useMemo(() => (lib.data?.items ?? []) as LibrarySong[], [lib.data]);
  const nextCursor = lib.data?.next_cursor ?? null;

  // What "Select all" read beyond the shown page for one search, and whether the list's limit cut it short.
  const [bulk, setBulk] = useState<{ q: string; ids: string[]; complete: boolean; capped: boolean } | null>(null);
  const [bulkLoading, setBulkLoading] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const bulkHere = bulk && bulk.q === q ? bulk : null;
  const matchIds = useMemo(() => {
    const ids = songs.filter((s) => !existingIds.has(s.file_id)).map((s) => s.file_id);
    const known = new Set(ids);
    for (const id of bulkHere?.ids ?? []) if (!known.has(id) && !existingIds.has(id)) { known.add(id); ids.push(id); }
    return ids;
  }, [songs, bulkHere, existingIds]);
  const complete = !nextCursor || !!bulkHere?.complete;
  const matchSet = useMemo(() => new Set(matchIds), [matchIds]);
  let selectedElsewhere = 0;
  for (const id of selected) if (!matchSet.has(id) && !existingIds.has(id)) selectedElsewhere++;
  const all = selectAllModel(matchIds, complete, (id) => selected.has(id), selectedElsewhere, existingIds.size);
  const selectAllDisabled = bulkLoading || songs.length === 0 || (complete && matchIds.length === 0) || (all.state === 'none' && all.room === 0);

  const tickAll = (ids: readonly string[]) => {
    setSelected((prev) => {
      const next = new Set(prev);
      const fits = Math.max(0, all.room - all.ticked);
      for (const id of ids.filter((x) => !next.has(x)).slice(0, fits)) next.add(id);
      return next;
    });
  };

  const onSelectAll = async () => {
    if (selectAllDisabled) return;
    if (all.state === 'all') {
      setSelected((prev) => new Set([...prev].filter((id) => !matchSet.has(id))));
      return;
    }
    for (const s of songs) seen.current.set(s.file_id, s);
    const need = all.room - all.ticked;
    const fresh = matchIds.filter((id) => !selected.has(id));
    if (complete || fresh.length > need) {
      setBulk({ q, ids: matchIds, complete, capped: fresh.length > need });
      tickAll(matchIds);
      return;
    }
    const searched = q;
    setBulkLoading(true);
    try {
      const known = new Set(matchIds);
      const rest = await readRemainingSongs(
        nextCursor,
        (cursor) => getLibrary(ws, { view: 'songs', ...(searched ? { q: searched } : {}), cursor, limit: 500 }),
        (s) => !known.has(s.file_id) && !existingIds.has(s.file_id) && !selected.has(s.file_id),
        need,
        fresh.length,
      );
      if (!alive.current) return;
      for (const s of rest.songs) seen.current.set(s.file_id, s);
      const ids = [...matchIds, ...rest.songs.map((s) => s.file_id)];
      setBulk({ q: searched, ids, complete: rest.exhausted, capped: fresh.length + rest.songs.length > need });
      tickAll(ids);
    } catch {
      if (alive.current) toast.error(t('common.error.somethingWentWrong'));
    } finally {
      if (alive.current) setBulkLoading(false);
    }
  };

  const toggle = (id: string) => {
    const song = songs.find((s) => s.file_id === id);
    if (song) seen.current.set(id, song);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const onAdd = () => {
    const ids = [...selected];
    if (ids.length === 0) return;
    if (onPicked || !listId) {
      onPicked?.(ids.map((id) => seen.current.get(id)).filter((s): s is LibrarySong => !!s));
      onOpenChange(false);
      return;
    }
    add.mutate({ id: listId, fileIds: ids }, {
      onSuccess: () => { toast.success(t('music.status.addedCountSongs', { count: ids.length })); onOpenChange(false); },
      onError: (err) => toast.error(err instanceof ListFullError ? t('music.error.playlistIsFull') : t('common.error.somethingWentWrong')),
    });
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!add.isPending) onOpenChange(o); }}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-xl" data-testid="add-songs-dialog">
        <DialogHeader>
          <DialogTitle>{t('music.heading.addSongs')}</DialogTitle>
        </DialogHeader>
        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            autoFocus
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('music.placeholder.searchYourSongs')}
            aria-label={t('music.placeholder.searchYourSongs')}
            className="ps-9"
            dir="auto"
          />
        </div>
        <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t('music.label.audioInFiles')}</p>
        <div className="-mx-1 min-h-48 flex-1 overflow-y-auto px-1">
          {lib.isLoading ? (
            <div className="flex flex-col gap-2" aria-busy="true">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-10 rounded-lg" />)}</div>
          ) : lib.isError && !lib.data ? (
            <ErrorState compact icon={Music} description={apiErrorMessage(lib.error)} onRetry={() => void lib.refetch()} />
          ) : songs.length === 0 ? (
            <EmptyState size="compact" icon={Music} cards="rows" title={t('music.empty.noSongsFound')} description={t('search.label.tryADifferentSearchTerm')} />
          ) : (
            <>
            <button
              type="button"
              role="checkbox"
              aria-checked={all.state === 'all' ? true : all.state === 'some' ? 'mixed' : false}
              aria-busy={bulkLoading || undefined}
              disabled={selectAllDisabled}
              onClick={() => void onSelectAll()}
              data-testid="add-songs-select-all"
              className="mb-1 flex w-full items-center gap-3 rounded-lg border-b px-2 py-2 text-start text-sm font-medium hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60"
            >
              <span className={`flex size-5 shrink-0 items-center justify-center rounded border ${all.state !== 'none' && !bulkLoading ? 'border-primary bg-primary text-primary-foreground' : ''}`}>
                {bulkLoading ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  : all.state === 'all' ? <Check className="size-3.5" aria-hidden="true" />
                    : all.state === 'some' ? <Minus className="size-3.5" aria-hidden="true" /> : null}
              </span>
              <span className="flex-1">{t('common.action.selectAll')}</span>
            </button>
            {bulkHere?.capped && all.state !== 'none' && (
              <p role="status" className="px-2 pb-2 text-xs text-muted-foreground" data-testid="add-songs-room-note">
                {t('music.label.onlyCountMoreSongsFit', { count: all.room })}
              </p>
            )}
            <ul className="flex flex-col" data-testid="add-songs-list">
              {songs.map((s) => {
                const inList = existingIds.has(s.file_id);
                const on = selected.has(s.file_id);
                const title = s.title?.trim() || s.name.replace(/\.[^.]+$/, '');
                return (
                  <li key={s.file_id}>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={on || inList}
                      disabled={inList}
                      data-song={s.file_id}
                      onClick={() => toggle(s.file_id)}
                      className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-start text-sm hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60"
                    >
                      <span className={`flex size-5 shrink-0 items-center justify-center rounded border ${on || inList ? 'border-primary bg-primary text-primary-foreground' : ''}`}>
                        {(on || inList) && <Check className="size-3.5" aria-hidden="true" />}
                      </span>
                      <ListCover fileIds={[s.file_id]} size="row" kind="album" />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate font-medium" dir="auto">{title}</span>
                        {s.artist && <span className="truncate text-xs text-muted-foreground" dir="auto">{s.artist}</span>}
                      </span>
                      {inList && <span className="text-xs text-muted-foreground">{t('music.label.inPlaylist')}</span>}
                      {s.duration_ms ? <span className="text-xs tabular-nums text-muted-foreground">{mmss(s.duration_ms / 1000)}</span> : null}
                    </button>
                  </li>
                );
              })}
            </ul>
            </>
          )}
          {!lib.isLoading && songs.length > 0 && (lib.data?.total ?? 0) > songs.length && (
            <p className="px-2 pt-3 text-xs text-muted-foreground" data-testid="add-songs-truncated">{t('music.label.showingFirstCountSongs', { count: songs.length })}</p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={add.isPending}>{t('common.action.cancel')}</Button>
          <Button onClick={onAdd} disabled={selected.size === 0 || add.isPending || bulkLoading} data-action="confirm-add-songs">
            {add.isPending && <Loader2 className="size-4 animate-spin" />}
            {t('music.action.addCountSongs', { count: selected.size })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
