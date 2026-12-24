// Album > one album: the title (renamed in place by its owner or an
// editor), counts, members and Share, Add photos, Upload into the album's
// folder, the banner when that folder is in Trash, and the photos drawn by
// the album's kind (layoutOf): Gallery is the day-grouped Timeline, Trip the
// route map and one section per place (components/album/layouts). Owners and
// editors can change the kind, select photos and remove them
// from the album; photos stored in the album's own folder go through the
// move-or-delete dialog instead, because the server refuses to drop them.
// With album links on, the More menu holds "Share link…" (owner or editor
// with create_share_links), a badge counts the live links, Link activity
// opens the comments panel (also from a notification's ?activity=<linkId>),
// and a banner says the links are paused while the folder is in Trash.
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ImageMinus, ImagePlus, Images, LayoutGrid, Link2, Loader2, Lock, MessageSquare, MoreHorizontal, Pencil, Share2, Trash2, Upload, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { ApiError, apiErrorMessage } from '@/api/client';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { AlbumLinkDialog } from '@/components/album/links/album-link-dialog';
import { LinkActivityPanel } from '@/components/album/links/link-activity-panel';
import { useAlbumLinksEnabled } from '@/hooks/use-album-enabled';
import { useAlbumLinks } from '@/hooks/use-album-links';
import { usePermissions } from '@/hooks/use-permissions';
import { FileViewer } from '@/components/file-viewer';
import { ChangeLayoutDialog } from '@/components/album/change-layout-dialog';
import { LayoutBadge } from '@/components/album/layout-badge';
import { BoardBody } from '@/components/album/layouts/board-body';
import { GalleryBody } from '@/components/album/layouts/gallery-body';
import { StoryBody } from '@/components/album/layouts/story-body';
import { TripBody } from '@/components/album/layouts/trip-body';
import type { AlbumBodyProps } from '@/components/album/layouts/types';
import { AddPhotosDialog } from '@/components/album/add-photos-dialog';
import { MembersDialog, initialsOf, useWorkspaceRoster } from '@/components/album/members-dialog';
import { RemoveFromAlbumDialog } from '@/components/album/remove-from-album-dialog';
import {
  albumsQueryKey, useAlbum, useAlbumItems, useAlbumPlaces, useDeleteAlbum, useEnsureAlbumHomeFolder, useRemoveAlbumItems, useUpdateAlbum,
} from '@/hooks/use-albums';
import { tripSummary } from '@/lib/album-summary';
import { useFavouriteFiles } from '@/hooks/use-favourite-files';
import { useFileContextActions } from '@/hooks/use-file-context-actions';
import { InHomeFolderError, type AlbumAccess, type HomeFolderReason } from '@/lib/album-api';
import { layoutOf, type AlbumLayout } from '@/lib/album-layout';
import { LIBRARY_QUERY_ROOT, plural, type LibraryItem } from '@/lib/library-request';
import { uploadFromPicker } from '@/lib/upload-drop';
import { useT } from '@/lib/i18n';
import type { MessageKey } from '@/i18n/keys';
import { toast } from '@/lib/toast';
import { useUploads } from '@/stores/uploads';
import { useWorkspace } from '@/stores/workspace';

const MANAGE: ReadonlySet<AlbumAccess> = new Set<AlbumAccess>(['owner', 'editor']);
const ADD: ReadonlySet<AlbumAccess> = new Set<AlbumAccess>(['owner', 'editor', 'contributor']);

/** Why Upload is off, in words. */
export const UPLOAD_OFF_REASON: Record<Exclude<HomeFolderReason, null>, MessageKey> = {
  role: 'album.description.uploadOffRole',
  permission: 'album.description.uploadOffPermission',
  out_of_scope: 'album.description.uploadOffOutOfScope',
  trashed: 'album.description.uploadOffTrashed',
};

const MAX_AVATARS = 4;

export default function AlbumDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const wsId = useWorkspace((s) => s.activeId);
  // Keyed, so selection, dialogs and the rename field never carry over to another album.
  return <AlbumDetail key={`${wsId}|${id}`} albumId={id} wsId={wsId} />;
}

function AlbumDetail({ albumId, wsId }: { albumId: string; wsId: string }) {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const detail = useAlbum(albumId);
  const album = detail.data?.album;
  const access = detail.data?.access;
  const members = detail.data?.members ?? [];
  const home = detail.data?.home_folder;
  // Board is upload order, shown as "newest first"; the other kinds follow the album's sort.
  const items = useAlbumItems(album ? albumId : null, layoutOf(album ?? {}) === 'board' ? 'uploaded_desc' : (album?.sort_mode ?? 'taken_desc'));
  const favourites = useFavouriteFiles();
  const update = useUpdateAlbum();
  const remove = useRemoveAlbumItems();
  const del = useDeleteAlbum();
  const ensureHome = useEnsureAlbumHomeFolder();

  const canManage = !!access && MANAGE.has(access);
  const canAdd = !!access && ADD.has(access);
  const isOwner = access === 'owner';

  // Album links: anyone with album access reads them; creating needs owner or
  // editor and the role's create_share_links.
  const linksOn = useAlbumLinksEnabled();
  const { can } = usePermissions();
  const linksQuery = useAlbumLinks(linksOn && album ? albumId : null);
  const links = linksOn ? (linksQuery.data ?? []) : [];
  const canShareLink = linksOn && canManage && can('create_share_links');
  // The links dialog also opens for a caller who may only copy, edit or revoke
  // an existing link: each card shows what its server `can` block allows.
  const canOpenLinks = canShareLink || links.some((l) => l.can.see_token || l.can.edit || l.can.revoke);
  const liveLinks = links.filter((l) => l.live).length;
  const [searchParams, setSearchParams] = useSearchParams();
  const activityParam = searchParams.get('activity');
  const [linkDialog, setLinkDialog] = useState(false);
  const [activity, setActivityOpen] = useState(() => !!activityParam);
  // Closing the panel drops ?activity=, so a reload or Back does not open it again.
  const setActivity = (open: boolean) => {
    setActivityOpen(open);
    if (!open && searchParams.has('activity')) {
      setSearchParams((prev) => { const next = new URLSearchParams(prev); next.delete('activity'); return next; }, { replace: true });
    }
  };
  // A notification tapped while this album is already open changes only the query: open the panel then too.
  useEffect(() => {
    if (activityParam) setActivityOpen(true);
  }, [activityParam]);

  // Names for the member avatars; only asked for when someone is on the album.
  const roster = useWorkspaceRoster(members.some((m) => m.principal_type === 'user'));
  const names = useMemo(() => new Map(roster.members.map((m) => [m.user_id, m.name])), [roster.members]);

  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState('');
  const [sharing, setSharing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [keepFolder, setKeepFolder] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [homeIds, setHomeIds] = useState<string[] | null>(null);
  const [viewing, setViewing] = useState<LibraryItem | null>(null);
  const [changingKind, setChangingKind] = useState(false);
  const layout = layoutOf(album ?? {});
  // The Trip header's days and places; the same cached query the Trip body reads.
  const tripPlaces = useAlbumPlaces(layout === 'trip' ? albumId : null);
  const trip = useMemo(() => tripSummary(tripPlaces.data?.sections ?? [], tripPlaces.data?.noLocation ?? []), [tripPlaces.data]);
  // The files the body shows, in its order (Trip: places in route order, then
  // no location). Tagged with the layout, so a kind change never keeps another
  // body's list; Gallery shows the feed as it comes and reports nothing.
  const [bodyFiles, setBodyFiles] = useState<{ layout: AlbumLayout; files: LibraryItem[] } | null>(null);
  const onFilesChange = useCallback((f: LibraryItem[]) => setBodyFiles({ layout, files: f }), [layout]);
  const shownFiles = bodyFiles?.layout === layout ? bodyFiles.files : null;
  const fileInput = useRef<HTMLInputElement | null>(null);
  const renameSettled = useRef(true);

  const refreshAll = useCallback(() => {
    void qc.invalidateQueries({ queryKey: albumsQueryKey(wsId) });
    void qc.invalidateQueries({ queryKey: [LIBRARY_QUERY_ROOT, wsId] });
  }, [qc, wsId]);

  // Uploads land in the album's folder, so the album refreshes as each one completes.
  const completed = useUploads((s) => s.items.filter((i) => i.status === 'complete').length);
  const lastCompleted = useRef(completed);
  useEffect(() => {
    if (completed > lastCompleted.current) refreshAll();
    lastCompleted.current = completed;
  }, [completed, refreshAll]);

  const toggle = useCallback((fid: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(fid)) next.delete(fid); else next.add(fid);
    return next;
  }), []);
  const selectMany = useCallback((ids: string[]) => setSelected((prev) => new Set([...prev, ...ids])), []);
  const clear = useCallback(() => setSelected(new Set()), []);

  // The Files right-click menu. Owners and editors also get Remove from album,
  // for the selection when the tile is part of it (the selection bar's flow,
  // move-or-delete dialog included). A ref, because onRemove is declared below.
  const removeRef = useRef<(ids: string[]) => void>(() => {});

  const menu = useFileContextActions({
    files: shownFiles ?? items.files,
    canLock: items.canLock,
    canHide: items.canHide,
    onView: (f) => { if (f.lock_mode !== 'full_lock') setViewing(f); },
    extraItems: (f) => [{
      label: t('album.action.removeFromAlbum'),
      icon: <ImageMinus />,
      hidden: !canManage,
      disabled: remove.isPending,
      onClick: () => removeRef.current(selected.has(f.id) ? [...selected] : [f.id]),
    }],
  });

  // Only a 404/403 means the album is gone or not ours; anything else (offline, a 500) gets Try again,
  // and only when there is no album to show: a failed refresh must not close a dialog somebody is filling in.
  const gone = detail.error instanceof ApiError && (detail.error.status === 404 || detail.error.status === 403);
  if (detail.isError && !gone && !detail.data) {
    return (
      <div className="px-4 pt-6 sm:px-6 lg:px-10">
        <ErrorState icon={Images} cards="photos" description={apiErrorMessage(detail.error)} onRetry={() => { void detail.refetch(); }} />
      </div>
    );
  }
  if (gone) {
    return (
      <div className="px-4 pt-6 sm:px-6 lg:px-10">
        <EmptyState icon={Images} cards="photos" title={t('album.empty.albumNotFound')} description={t('share-analytics.error.itMayHaveBeenDeletedOrYouMayNotHavePermission')} primary={{ label: t('album.label.albums'), to: '/album' }} />
      </div>
    );
  }
  if (!album || !access || !home) {
    return (
      <div className="flex flex-col gap-6 px-4 pt-6 sm:px-6 lg:px-10" aria-busy="true">
        <Skeleton className="h-10 w-72 rounded-lg" />
        <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-1">
          {Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="aspect-square rounded-md" />)}
        </div>
      </div>
    );
  }

  // One edit ends once: Enter or blur saves, Escape cancels. The input's blur
  // as it unmounts must not save a second time, or save what Escape dropped.
  const startRename = () => { renameSettled.current = false; setDraft(album.title); setRenaming(true); };
  const commitRename = () => {
    if (renameSettled.current) return;
    renameSettled.current = true;
    const title = draft.trim();
    setRenaming(false);
    if (!title || title === album.title) return;
    update.mutate({ id: albumId, patch: { title } }, { onError: () => toast.error(t('common.error.somethingWentWrong')) });
  };
  const cancelRename = () => {
    renameSettled.current = true;
    setRenaming(false);
  };
  const onRenameKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); commitRename(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelRename(); }
  };

  const onPickFiles = async (files: FileList | null) => {
    const list = files ? Array.from(files) : [];
    if (fileInput.current) fileInput.current.value = '';
    if (list.length === 0) return;
    try {
      const folderId = await ensureHome.mutateAsync({ id: albumId });
      await uploadFromPicker(list, { workspace_id: wsId, folder_id: folderId });
    } catch {
      toast.error(t('common.error.somethingWentWrong'));
    }
  };

  const onRemove = (ids: string[] = [...selected]) => {
    remove.mutate({ id: albumId, fileIds: ids }, {
      onSuccess: () => {
        toast.success(t('album.status.removedFromAlbum'));
        setSelected((prev) => new Set([...prev].filter((x) => !ids.includes(x))));
      },
      onError: (err) => {
        // Part of a big selection may have gone before the failure, so the album refreshes either way.
        refreshAll();
        if (!(err instanceof InHomeFolderError)) { toast.error(t('common.error.somethingWentWrong')); return; }
        // Every pointer outside the folder is already removed (removeAlbumItems
        // does that); the ones stored in the folder wait for the member's choice,
        // and only they stay selected.
        const inFolder = new Set(err.fileIds);
        setSelected((prev) => new Set([...prev].filter((x) => inFolder.has(x) || !ids.includes(x))));
        setHomeIds(err.fileIds);
      },
    });
  };

  removeRef.current = onRemove;

  const onDelete = () => {
    del.mutate({ id: albumId, keepFolder }, {
      onSuccess: () => navigate('/album'),
      onError: () => toast.error(t('common.error.somethingWentWrong')),
    });
  };

  const userMembers = members.filter((m) => m.principal_type === 'user');
  // A link that would be live but for the folder in Trash: not revoked, not expired.
  const nowSec = Math.floor(Date.now() / 1000);
  const linksPaused = home.state === 'trashed' && links.some((l) => !l.revoked && (l.expires_at === null || l.expires_at > nowSec));
  const sharedWithEveryone = members.some((m) => m.principal_type === 'workspace');
  const files = shownFiles ?? items.months.flatMap((m) => m.files);
  const reason = home.can_upload ? null : home.reason;

  const bodyProps: AlbumBodyProps = {
    albumId,
    items,
    selected,
    selectable: canManage,
    favourites: favourites.ids,
    activeId: viewing?.id ?? null,
    onOpen: (f) => { if (f.lock_mode !== 'full_lock') setViewing(f); },
    onToggleSelect: toggle,
    onSelectMany: selectMany,
    onFavourite: (fid) => { favourites.toggle(fid).catch(() => toast.error(t('common.error.somethingWentWrong'))); },
    onContextMenu: menu.onContextMenu,
    onFilesChange,
    onAddPhotos: canAdd ? () => setAdding(true) : undefined,
  };
  const body = layout === 'trip' ? <TripBody {...bodyProps} />
    : layout === 'board' ? <BoardBody {...bodyProps} />
    : layout === 'story' && album ? <StoryBody {...bodyProps} album={album} canEdit={canManage} />
    : <GalleryBody {...bodyProps} />;

  return (
    <div className="flex flex-col gap-6 px-4 pt-6 pb-14 sm:px-6 lg:px-10">
      <header className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            {renaming ? (
              <input
                aria-label={t('common.action.rename')}
                autoFocus
                value={draft}
                maxLength={120}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={onRenameKey}
                onBlur={commitRename}
                dir="auto"
                data-testid="album-title-input"
                className="w-full min-w-0 rounded-lg border bg-background px-2 py-1 text-3xl font-bold tracking-tight sm:text-4xl"
              />
            ) : (
              <div className="flex min-w-0 items-center gap-2">
                {/* Once a Story has photos its title is the h1 on its cover; the header keeps the badge and rename. */}
                {!(layout === 'story' && items.months.length > 0) && <h1 className="truncate text-3xl font-bold tracking-tight sm:text-4xl" dir="auto">{album.title}</h1>}
                <LayoutBadge layout={layout} className="shrink-0" />
                {canManage && (
                  <Button variant="ghost" size="icon-sm" onClick={startRename} aria-label={t('common.action.rename')} title={t('common.action.rename')}>
                    <Pencil className="size-4" />
                  </Button>
                )}
              </div>
            )}
            {album.description && <p className="max-w-prose text-sm text-muted-foreground" dir="auto">{album.description}</p>}
            <p data-testid="album-count" className="text-sm text-muted-foreground tabular-nums">{items.months.length > 0 || !items.isLoading ? [
              ...(layout === 'trip' && trip.range ? [trip.range] : []),
              plural('photos', items.total),
              ...(layout === 'trip' && trip.places > 0 ? [t('album.label.countPlaces', { count: trip.places })] : []),
              ...(layout === 'board' ? [t('album.label.newestFirst')] : []),
            ].join(' · ') : ''}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(userMembers.length > 0 || sharedWithEveryone) ? (
              <div className="flex items-center -space-x-2 rtl:space-x-reverse" aria-label={t('common.label.members')} data-testid="album-members">
                {sharedWithEveryone && (
                  <span className="flex size-8 items-center justify-center rounded-full border-2 border-background bg-green-500/15 text-green-700 dark:text-green-300" title={t('album.label.everyoneInThisWorkspace')}>
                    <Images className="size-3.5" />
                  </span>
                )}
                {userMembers.slice(0, MAX_AVATARS).map((m) => (
                  <span key={m.principal_id} className="flex size-8 items-center justify-center rounded-full border-2 border-background bg-muted text-[11px] font-semibold" title={names.get(m.principal_id)}>
                    {initialsOf(names.get(m.principal_id))}
                  </span>
                ))}
                {userMembers.length > MAX_AVATARS && (
                  <span className="flex size-8 items-center justify-center rounded-full border-2 border-background bg-muted text-[11px] font-semibold tabular-nums">+{userMembers.length - MAX_AVATARS}</span>
                )}
              </div>
            ) : isOwner && (
              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-foreground/80" data-tag="private">
                <Lock className="size-3" /> {t('album.label.onlyYouSeeThisAlbum')}
              </span>
            )}
            {canManage && (
              <Button variant="outline" onClick={() => setSharing(true)} data-action="share">
                <Share2 className="size-4" /> {t('common.action.share')}
              </Button>
            )}
            {liveLinks > 0 && (canOpenLinks ? (
              <button type="button" onClick={() => setLinkDialog(true)} className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary hover:bg-primary/15" data-testid="album-link-badge">
                <Link2 className="size-3" /> {t('album.links.badge', { count: liveLinks })}
              </button>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary" data-testid="album-link-badge">
                <Link2 className="size-3" /> {t('album.links.badge', { count: liveLinks })}
              </span>
            ))}
            {links.length > 0 && (
              <Button variant="outline" onClick={() => setActivity(true)} data-action="link-activity">
                <MessageSquare className="size-4" /> {t('album.links.activity')}
              </Button>
            )}
            {canManage && (
              <Button variant="outline" onClick={() => setChangingKind(true)} data-action="change-kind">
                <LayoutGrid className="size-4" /> {t('album.action.changeKind')}
              </Button>
            )}
            {canAdd && (
              <Button variant="outline" onClick={() => setAdding(true)} data-action="add-photos">
                <ImagePlus className="size-4" /> {t('album.action.addPhotos')}
              </Button>
            )}
            <Button
              onClick={() => fileInput.current?.click()}
              disabled={!home.can_upload || ensureHome.isPending}
              aria-describedby={reason ? 'album-upload-reason' : undefined}
              data-action="upload"
            >
              {ensureHome.isPending ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
              {t('common.action.upload')}
            </Button>
            <input ref={fileInput} type="file" multiple accept="image/*,video/*,.heic,.heif" hidden onChange={(e) => void onPickFiles(e.target.files)} data-testid="album-upload-input" />
            {canShareLink && (
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={t('common.accessibility.moreActions')} title={t('common.accessibility.moreActions')} data-testid="album-more" />}>
                  <MoreHorizontal className="size-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => setLinkDialog(true)} data-action="share-link"><Link2 /> {t('album.links.share')}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {isOwner && (
              <Button variant="ghost" size="icon" onClick={() => setDeleting(true)} aria-label={t('album.action.deleteAlbum')} title={t('album.action.deleteAlbum')} data-action="delete-album">
                <Trash2 className="size-4" />
              </Button>
            )}
          </div>
        </div>
        {reason && (
          <p id="album-upload-reason" className="text-xs text-muted-foreground sm:text-end" data-reason={reason}>{t(UPLOAD_OFF_REASON[reason])}</p>
        )}
        {home.state === 'trashed' && (
          <div role="status" className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-100" data-testid="album-trashed-banner">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>{t('album.description.thisAlbumsFolderIsInTrash')}</span>
          </div>
        )}
        {linksPaused && (
          <div role="status" className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-100" data-testid="album-links-paused-banner">
            <Link2 className="mt-0.5 size-4 shrink-0" />
            <span>{t('album.links.paused')}</span>
          </div>
        )}
      </header>

      {body}

      {selected.size > 0 && (
        <div className="pointer-events-none sticky bottom-4 z-30 flex justify-center px-4" data-testid="album-detail-selection-bar">
          <div role="toolbar" aria-label={t('common.label.totalselectedSelected', { totalSelected: selected.size })}
            className="pointer-events-auto flex items-center gap-1 rounded-full border bg-popover/95 p-1.5 ps-4 text-sm shadow-lg backdrop-blur-md">
            <span className="me-2 font-semibold tabular-nums whitespace-nowrap">{t('common.label.totalselectedSelected', { totalSelected: selected.size })}</span>
            <Button variant="ghost" size="sm" className="rounded-full" disabled={remove.isPending} onClick={() => onRemove()} data-action="remove-from-album">
              {remove.isPending ? <Loader2 className="size-4 animate-spin" /> : <X className="size-4" />} {t('album.action.removeFromAlbum')}
            </Button>
            <Button variant="ghost" size="icon-sm" className="rounded-full" onClick={clear} aria-label={t('common.action.clear')} title={t('common.action.clear')}>
              <X className="size-4" />
            </Button>
          </div>
        </div>
      )}

      {canManage && (
        <MembersDialog open={sharing} onOpenChange={setSharing} albumId={albumId} ownerId={album.created_by} members={members} />
      )}
      {canOpenLinks && (
        <AlbumLinkDialog open={linkDialog} onOpenChange={setLinkDialog} albumId={albumId} albumTitle={album.title} links={links} canCreate={canShareLink} />
      )}
      {linksOn && links.length > 0 && (
        <LinkActivityPanel open={activity} onOpenChange={setActivity} albumId={albumId} links={links} initialLinkId={activityParam} />
      )}
      {canManage && <ChangeLayoutDialog open={changingKind} onOpenChange={setChangingKind} album={album} />}
      <AddPhotosDialog open={adding} albumId={albumId} albumTitle={album.title} onOpenChange={setAdding} />
      <RemoveFromAlbumDialog
        open={homeIds !== null}
        workspaceId={wsId}
        albumId={albumId}
        homeFolderId={home.id}
        fileIds={homeIds ?? []}
        files={files}
        onOpenChange={(o) => { if (!o) setHomeIds(null); }}
        onDone={() => { setHomeIds(null); clear(); refreshAll(); }}
      />

      <Dialog open={deleting} onOpenChange={(o) => { if (!del.isPending) setDeleting(o); }}>
        <DialogContent className="sm:max-w-md" data-testid="delete-album-dialog">
          <DialogHeader>
            <DialogTitle>{t('common.heading.areYouSure')}</DialogTitle>
            <DialogDescription>{t('album.description.youAreDeletingTheAlbumTitle', { title: album.title })}</DialogDescription>
          </DialogHeader>
          <label className="flex items-center gap-2.5 text-sm">
            <input type="checkbox" checked={keepFolder} onChange={(e) => setKeepFolder(e.target.checked)} className="size-4 accent-[var(--primary)]" data-testid="keep-folder" />
            {t('album.label.keepTheFolderAndItsFiles')}
          </label>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(false)} disabled={del.isPending}>{t('common.action.cancel')}</Button>
            <Button variant="destructive" onClick={onDelete} disabled={del.isPending} data-action="confirm-delete-album">
              {del.isPending && <Loader2 className="size-4 animate-spin" />}
              {t('album.action.deleteAlbum')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {menu.element}

      {viewing && (
        <FileViewer
          file={viewing}
          files={files}
          workspaceId={wsId}
          onClose={() => setViewing(null)}
          onNavigate={(f) => setViewing(f as LibraryItem)}
          onRefresh={() => { items.refresh(); refreshAll(); }}
          actions={{ isFavourite: favourites.ids.has(viewing.id), onToggleFavourite: (f) => { void favourites.toggle(f.id).catch(() => {}); } }}
        />
      )}
    </div>
  );
}
