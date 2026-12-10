/**
 * Music > one list (the playlist variant): the cover, title, description, who
 * made it and how long it runs; Play, Shuffle, Add songs, Share and the menu
 * (Rename, Delete); the access chip; and the song table. A row plays the
 * whole list from that song.
 *
 * What a member can do follows their access: everybody listens; contributors
 * add songs; editors and owners also reorder, remove and rename; only the
 * owner shares or deletes.
 *
 * A music album (kind album) is the same page with its own header (one large
 * cover, "EP · 2026", artist, Released / genre / Made by), Edit album and
 * Upload (songs go into the album's own folder), tracks numbered from 1 in
 * the album's order, and a "Who can listen" card beside the table.
 *
 * A reorder shows at once and is sent as the whole order. If the list changed
 * under the member (StaleOrderError) the page reloads it and says so.
 */
import { useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2, ListMusic, MoreHorizontal, Pencil, Play, Plus, Share2, Shuffle, Trash2, Upload } from 'lucide-react';
import { ApiError, apiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { initialsOf, useWorkspaceRoster } from '@/components/album/members-dialog';
import { AddSongsDialog } from '@/components/music/add-songs-dialog';
import { AlbumDialog } from '@/components/music/album-dialog';
import { ALBUM_TYPES } from '@/components/music/album-types';
import { AccessChip, ListChips } from '@/components/music/chips';
import { CreatePlaylistDialog } from '@/components/music/create-playlist-dialog';
import { listDuration } from '@/components/music/duration';
import { itemToTrack } from '@/components/music/queue-tracks';
import { ShareDialog } from '@/components/music/share-dialog';
import { ListCover } from '@/components/music/list-cover';
import { SongTable } from '@/components/music/song-table';
import { useFavouriteFiles } from '@/hooks/use-favourite-files';
import {
  MUSIC_QUERY_ROOT, musicQueryKey, useDeleteMusicList, useMusicItems, useMusicList, useRemoveMusicItems, useReorderMusicItems,
} from '@/hooks/use-music';
import { formatDateWith, formatRelative } from '@/lib/format-locale';
import { useT } from '@/lib/i18n';
import { StaleOrderError, type MusicAccess, type MusicItem, type MusicList, type MusicMember } from '@/lib/music-api';
import { uploadAudioToAlbum } from '@/lib/music-upload';
import { toast } from '@/lib/toast';
import { useMusicPlayer } from '@/stores/music-player';
import { useWorkspace } from '@/stores/workspace';
import type { T } from '@/i18n/translator';

const EDIT: ReadonlySet<MusicAccess> = new Set<MusicAccess>(['owner', 'editor']);
const CONTRIBUTE: ReadonlySet<MusicAccess> = new Set<MusicAccess>(['owner', 'editor', 'contributor']);

const MAX_AVATARS = 4;

export default function MusicListDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const wsId = useWorkspace((s) => s.activeId);
  // Keyed, so dialogs and a half-made reorder never carry over to another list.
  return <ListDetail key={`${wsId}|${id}`} listId={id} wsId={wsId} />;
}

/** "2026-03-14" as a date in the member's language (the day as written, whatever the time zone). */
function releasedOn(date: string): string {
  return formatDateWith(new Date(`${date}T00:00:00Z`), { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
}

/** "EP · 2026": the type, then the release year when there is one. */
export function albumLabel(list: MusicList, t: T): string {
  const type = ALBUM_TYPES.find((x) => x.id === list.album_type);
  const typeLabel = type ? t(type.labelKey) : t('music.label.album');
  const year = list.release_date?.slice(0, 4);
  return year ? t('music.label.typeAndYear', { type: typeLabel, year }) : typeLabel;
}

/** Who can listen: nobody else, the whole workspace, or the people it was shared with. */
function WhoCanListen({ list, members, names }: { list: MusicList; members: MusicMember[]; names: Map<string, string> }) {
  const t = useT();
  const everyone = members.some((m) => m.principal_type === 'workspace');
  const people = members.filter((m) => m.principal_type === 'user');
  return (
    <aside className="flex flex-col gap-3 rounded-2xl border p-4" data-testid="who-can-listen">
      <h2 className="text-sm font-semibold">{t('music.heading.whoCanListen')}</h2>
      {everyone && <p className="text-sm" data-who="everyone">{t('album.label.everyoneInThisWorkspace')}</p>}
      {people.length > 0 && (
        <ul className="flex flex-col gap-2">
          {people.map((m) => (
            <li key={m.principal_id} className="flex items-center gap-2 text-sm">
              <span className="flex size-6 items-center justify-center rounded-full bg-muted text-[10px] font-semibold">{initialsOf(names.get(m.principal_id))}</span>
              <span className="truncate" dir="auto">{names.get(m.principal_id) ?? m.principal_id}</span>
            </li>
          ))}
        </ul>
      )}
      {!everyone && people.length === 0 && <p className="text-sm text-muted-foreground">{list.access === 'owner' ? t('music.label.onlyYou') : t('music.label.onlyPeopleItWasSharedWith')}</p>}
    </aside>
  );
}

function ListDetail({ listId, wsId }: { listId: string; wsId: string }) {
  const t = useT();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const qc = useQueryClient();
  const detail = useMusicList(listId);
  const itemsQuery = useMusicItems(listId);
  const favourites = useFavouriteFiles();
  const reorder = useReorderMusicItems();
  const remove = useRemoveMusicItems();
  const del = useDeleteMusicList();
  const currentFileId = useMusicPlayer((s) => s.queue[s.index]?.fileId ?? null);

  const list = detail.data?.list;
  const members = detail.data?.members ?? [];
  const access = list?.access;
  const canEdit = !!access && EDIT.has(access);
  const canAdd = !!access && CONTRIBUTE.has(access);
  const isOwner = access === 'owner';

  const roster = useWorkspaceRoster(true);
  const names = useMemo(() => new Map(roster.members.map((m) => [m.user_id, m.name])), [roster.members]);

  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editingAlbum, setEditingAlbum] = useState(false);
  const uploadInput = useRef<HTMLInputElement>(null);
  const [deleting, setDeleting] = useState(false);
  // The order the member just chose, shown until the server has it (or has refused it).
  const [pendingOrder, setPendingOrder] = useState<string[] | null>(null);

  const fetched = itemsQuery.data?.items;
  const items = useMemo(() => {
    if (!fetched) return [];
    if (!pendingOrder) return fetched;
    const byId = new Map(fetched.map((i) => [i.file_id, i]));
    const ordered = pendingOrder.map((fid) => byId.get(fid)).filter((i): i is MusicItem => !!i);
    return ordered.length === fetched.length ? ordered : fetched;
  }, [fetched, pendingOrder]);
  const existing = useMemo(() => new Set(items.map((i) => i.file_id)), [items]);

  // 404/403: the list is gone or not shared with this member, so "not found" with no retry.
  // Anything else (offline, 5xx) is a failed load: the error state, with Try again.
  const notFound = detail.isError && detail.error instanceof ApiError && (detail.error.status === 404 || detail.error.status === 403);
  if (detail.isError && !notFound && !list) {
    return (
      <div className="px-4 pt-6 sm:px-6 lg:px-10">
        <ErrorState icon={ListMusic} cards="rows" description={apiErrorMessage(detail.error)} onRetry={() => void detail.refetch()} />
      </div>
    );
  }
  if (notFound || (detail.isSuccess && !list)) {
    return (
      <div className="px-4 pt-6 sm:px-6 lg:px-10">
        <EmptyState icon={ListMusic} cards="rows" title={t('music.empty.playlistNotFound')} />
      </div>
    );
  }
  if (!list) {
    return (
      <div className="flex flex-col gap-6 px-4 pt-6 sm:px-6 lg:px-10" aria-busy="true">
        <div className="flex gap-6"><Skeleton className="size-56 rounded-2xl" /><Skeleton className="h-10 w-72 rounded-lg" /></div>
        {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-10 rounded-lg" />)}
      </div>
    );
  }

  const tracks = items.map((i) => itemToTrack(i, listId));
  const playFrom = (index: number) => useMusicPlayer.getState().playQueue(tracks, index);
  const onShuffle = () => {
    if (tracks.length === 0) return;
    useMusicPlayer.setState({ shuffle: true });
    useMusicPlayer.getState().playQueue(tracks, Math.floor(Math.random() * tracks.length));
  };

  const onReorder = (ids: string[]) => {
    setPendingOrder(ids);
    reorder.mutate({ id: listId, fileIds: ids }, {
      onSuccess: () => {
        // Write the order into the cache so the list never shows the old one while the refetch is on its way;
        // a newer reorder still in flight keeps its own pending order.
        qc.setQueryData<{ items: MusicItem[]; hiddenCount: number }>([MUSIC_QUERY_ROOT, wsId, 'items', listId], (old) => {
          if (!old) return old;
          const byId = new Map(old.items.map((i) => [i.file_id, i]));
          const next = ids.map((fid) => byId.get(fid)).filter((i): i is MusicItem => !!i);
          return next.length === old.items.length ? { ...old, items: next } : old;
        });
        setPendingOrder((cur) => (cur === ids ? null : cur));
      },
      onError: (err) => {
        setPendingOrder((cur) => (cur === ids ? null : cur));
        void qc.invalidateQueries({ queryKey: musicQueryKey(wsId) });
        toast.error(err instanceof StaleOrderError ? t('music.status.playlistChanged') : t('common.error.somethingWentWrong'));
      },
    });
  };
  const onRemove = (ids: string[]) => {
    remove.mutate({ id: listId, fileIds: ids }, { onError: () => toast.error(t('common.error.somethingWentWrong')) });
  };
  const isAlbum = list.kind === 'album';
  const onPickUpload = (files: FileList | null) => {
    const picked = files ? Array.from(files) : [];
    if (uploadInput.current) uploadInput.current.value = '';
    void uploadAudioToAlbum({ workspaceId: wsId, listId, files: picked, qc });
  };
  const onDelete = () => {
    del.mutate({ id: listId, keepFolder: true }, {
      onSuccess: () => navigate(isAlbum ? '/music/albums' : '/music/playlists'),
      onError: () => toast.error(t('common.error.somethingWentWrong')),
    });
  };

  const userMembers = members.filter((m) => m.principal_type === 'user');
  // Members other than the owner (and, for a member, other than themselves).
  const others = Math.max(0, list.member_count - (isOwner ? 0 : 1));
  const owner = list.owner_name;
  const byLine = isOwner && others === 0
    ? t('music.label.byYou')
    : owner ? (others > 0 ? t('music.label.byOwnerAndOthers', { owner, count: others }) : t('music.label.byOwner', { owner })) : '';
  const songsLine = `${t('music.label.countSongs', { count: list.song_count })}, ${listDuration(list.duration_ms, t)}`;
  const albumMeta = [
    songsLine,
    list.release_date ? t('music.label.releasedOn', { date: releasedOn(list.release_date) }) : null,
    list.genre,
    owner ? t('music.label.madeByOwner', { owner }) : null,
  ].filter(Boolean).join(' · ');
  const canUpload = isAlbum && canAdd && detail.data?.home_folder?.can_upload !== false;
  const hiddenCount = itemsQuery.data?.hiddenCount ?? 0;

  return (
    <div className="flex flex-col gap-6 px-4 pt-6 pb-14 sm:px-6 lg:px-10" data-music-page="list-detail">
      <header className="flex flex-col gap-5 sm:flex-row sm:items-end">
        <ListCover fileIds={list.cover_file_ids} coverFileId={list.cover_file_id} size="hero" kind={list.kind} />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold tracking-widest text-muted-foreground uppercase">{isAlbum ? albumLabel(list, t) : t('music.label.playlist')}</span>
            <ListChips list={list} />
            <AccessChip access={list.access} />
          </div>
          <h1 className="truncate text-3xl font-bold tracking-tight sm:text-5xl" dir="auto">{list.title}</h1>
          {isAlbum && list.artist && <p className="truncate text-lg font-medium text-foreground/80" dir="auto" data-testid="album-artist">{list.artist}</p>}
          {list.description && <p className="max-w-prose text-sm text-muted-foreground" dir="auto">{list.description}</p>}
          {isAlbum ? (
            <p className="text-sm text-muted-foreground" dir="auto" data-testid="album-meta">{albumMeta}</p>
          ) : (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
            {userMembers.length > 0 && (
              <span className="flex items-center -space-x-2 rtl:space-x-reverse" data-testid="list-members">
                {userMembers.slice(0, MAX_AVATARS).map((m) => (
                  <span key={m.principal_id} className="flex size-6 items-center justify-center rounded-full border-2 border-background bg-muted text-[10px] font-semibold" title={names.get(m.principal_id)}>
                    {initialsOf(names.get(m.principal_id))}
                  </span>
                ))}
              </span>
            )}
            {byLine && <span dir="auto">{byLine}</span>}
            <span className="tabular-nums">· {songsLine}</span>
            <span className="tabular-nums">· {t('music.label.updatedDate', { date: formatRelative(list.updated_at) })}</span>
          </div>
          )}
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="icon-lg"
          className="size-12 rounded-full bg-primary text-primary-foreground hover:bg-primary/90"
          onClick={() => playFrom(0)}
          disabled={tracks.length === 0}
          aria-label={t('music.action.play')}
          title={t('music.action.play')}
          data-action="play"
        >
          <Play className="size-5 fill-current" />
        </Button>
        <Button variant="outline" onClick={onShuffle} disabled={tracks.length === 0} data-action="shuffle">
          <Shuffle className="size-4" /> {t('music.action.shuffle')}
        </Button>
        {canAdd && (
          <Button variant="outline" onClick={() => setAdding(true)} data-action="add-songs">
            <Plus className="size-4" /> {t('music.action.addSongs')}
          </Button>
        )}
        {canUpload && (
          <>
            <Button variant="outline" onClick={() => uploadInput.current?.click()} data-action="upload-songs">
              <Upload className="size-4" /> {t('common.action.upload')}
            </Button>
            <input ref={uploadInput} type="file" multiple accept="audio/*" className="sr-only" tabIndex={-1} data-testid="album-upload-input" onChange={(e) => onPickUpload(e.target.files)} />
          </>
        )}
        {isOwner && (
          // The Share dialog opens whenever the page carries ?share=1 (the album form's "Chosen people" arrives that way too).
          <Button variant="outline" onClick={() => setParams((p) => { const n = new URLSearchParams(p); n.set('share', '1'); return n; })} data-action="share">
            <Share2 className="size-4" /> {t('common.action.share')}
          </Button>
        )}
        {isAlbum && canEdit && (
          <Button variant="outline" onClick={() => setEditingAlbum(true)} data-action="edit-album">
            <Pencil className="size-4" /> {t('music.action.editAlbum')}
          </Button>
        )}
        {(isAlbum ? isOwner : canEdit || isOwner) && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={t('common.accessibility.moreActions')} data-testid="list-menu" />}>
              <MoreHorizontal className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {!isAlbum && canEdit && <DropdownMenuItem onClick={() => setEditing(true)}><Pencil /> {t('common.action.rename')}</DropdownMenuItem>}
              {!isAlbum && canEdit && isOwner && <DropdownMenuSeparator />}
              {isOwner && <DropdownMenuItem variant="destructive" onClick={() => setDeleting(true)}><Trash2 /> {isAlbum ? t('music.action.deleteAlbum') : t('music.action.deletePlaylist')}</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {itemsQuery.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-12 rounded-lg" />)}</div>
      ) : itemsQuery.isError && !itemsQuery.data ? (
        <ErrorState icon={ListMusic} cards="rows" description={apiErrorMessage(itemsQuery.error)} onRetry={() => void itemsQuery.refetch()} />
      ) : items.length === 0 && hiddenCount === 0 ? (
        <EmptyState
          icon={ListMusic}
          title={isAlbum ? t('music.empty.noSongsInThisAlbum') : t('music.empty.noSongsInThisPlaylist')}
          description={t('music.description.songsStayInFiles')}
          cards="rows"
          primary={canAdd ? { label: t('music.action.addSongs'), onClick: () => setAdding(true), icon: Plus } : undefined}
        />
      ) : (
        <div className={isAlbum ? 'grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_16rem]' : undefined}>
        <SongTable
          items={items}
          currentFileId={currentFileId}
          canReorder={canEdit}
          canRemove={canEdit}
          showAddedBy={list.is_shared || !isOwner}
          numbering="index"
          hiddenCount={hiddenCount}
          nameOf={(uid) => names.get(uid) ?? null}
          favourites={favourites.ids}
          onFavourite={(fid) => { favourites.toggle(fid).catch(() => toast.error(t('common.error.somethingWentWrong'))); }}
          onPlay={playFrom}
          onRemove={onRemove}
          onReorder={onReorder}
        />
        {isAlbum && <WhoCanListen list={list} members={members} names={names} />}
        </div>
      )}

      {canAdd && (
        <p className="text-center text-sm text-muted-foreground">
          {t('music.label.addSongsFromFiles')}{' '}
          <button type="button" onClick={() => setAdding(true)} className="font-semibold text-foreground underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring" data-action="pick-from-files">
            {t('music.action.pickFromFiles')}
          </button>
        </p>
      )}

      {isOwner && (
        <ShareDialog
          list={list}
          open={params.get('share') === '1'}
          onOpenChange={(o) => { if (!o) setParams((p) => { const n = new URLSearchParams(p); n.delete('share'); return n; }, { replace: true }); }}
        />
      )}
      <AddSongsDialog open={adding} listId={listId} existingIds={existing} onOpenChange={setAdding} />
      <CreatePlaylistDialog open={editing} onOpenChange={setEditing} list={list} />
      {isAlbum && <AlbumDialog mode="edit" list={list} open={editingAlbum} onOpenChange={setEditingAlbum} onSaved={() => {}} />}

      <Dialog open={deleting} onOpenChange={(o) => { if (!del.isPending) setDeleting(o); }}>
        <DialogContent className="sm:max-w-md" data-testid="delete-list-dialog">
          <DialogHeader>
            <DialogTitle>{t('common.heading.areYouSure')}</DialogTitle>
            <DialogDescription>{isAlbum ? t('music.description.youAreDeletingTheAlbumTitle', { title: list.title }) : t('music.description.youAreDeletingThePlaylistTitle', { title: list.title })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(false)} disabled={del.isPending}>{t('common.action.cancel')}</Button>
            <Button variant="destructive" onClick={onDelete} disabled={del.isPending} data-action="confirm-delete-list">
              {del.isPending && <Loader2 className="size-4 animate-spin" />}
              {isAlbum ? t('music.action.deleteAlbum') : t('music.action.deletePlaylist')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
