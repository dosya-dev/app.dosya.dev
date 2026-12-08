/**
 * Add songs to a playlist: a search over the workspace's audio (the same
 * list Files holds, read through the Music library) with tick boxes, and one
 * button that adds the ticked songs as pointers. Nothing is moved or copied.
 * Songs already in the playlist are marked and cannot be ticked.
 */
import { useEffect, useRef, useState } from 'react';
import { Check, Loader2, Music, Search } from 'lucide-react';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useAddMusicItems, useMusicLibrary } from '@/hooks/use-music';
import { ListFullError, type LibrarySong } from '@/lib/music-api';
import { useT } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { mmss } from '@dosya-dev/audio-player';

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

  const lib = useMusicLibrary({ view: 'songs', ...(q ? { q } : {}), limit: 200 });
  const songs = (lib.data?.items ?? []) as LibrarySong[];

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
          ) : songs.length === 0 ? (
            <EmptyState icon={Music} title={t('music.empty.noSongsFound')} />
          ) : (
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
          )}
          {!lib.isLoading && songs.length > 0 && (lib.data?.total ?? 0) > songs.length && (
            <p className="px-2 pt-3 text-xs text-muted-foreground" data-testid="add-songs-truncated">{t('music.label.showingFirstCountSongs', { count: songs.length })}</p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={add.isPending}>{t('common.action.cancel')}</Button>
          <Button onClick={onAdd} disabled={selected.size === 0 || add.isPending} data-action="confirm-add-songs">
            {add.isPending && <Loader2 className="size-4 animate-spin" />}
            {t('music.action.addCountSongs', { count: selected.size })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
