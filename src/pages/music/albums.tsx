/**
 * Music > Albums: "Your albums" (the albums the member made or was given, with
 * a New album button) above "From your song tags" (the albums the song tags
 * describe, opened by key). Making an album needs the create-folders
 * permission, because an album has a folder of its own.
 */
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Disc3, Plus } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { apiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { AlbumDialog } from '@/components/music/album-dialog';
import { ListCard } from '@/components/music/list-card';
import { ListCover } from '@/components/music/list-cover';
import { MusicEmptyLibrary, useMusicLibraryEmpty } from '@/components/music/music-onboarding';
import { MUSIC_QUERY_ROOT, useMusicLibraryPaged, useMusicLists } from '@/hooks/use-music';
import { usePermissions } from '@/hooks/use-permissions';
import { useT } from '@/lib/i18n';
import type { MusicList, TagAlbum } from '@/lib/music-api';
import { useWorkspace } from '@/stores/workspace';

export function TagAlbumCard({ album }: { album: TagAlbum }) {
  const t = useT();
  return (
    <Link
      to={`/music/albums/tags/${encodeURIComponent(album.key)}`}
      data-tag-album={album.key}
      className="group flex flex-col gap-2.5 rounded-2xl focus-visible:outline-3 focus-visible:outline-offset-4 focus-visible:outline-ring"
    >
      <div className="transition-[filter] group-hover:brightness-105">
        <ListCover fileIds={[album.cover_file_id]} size="card" kind="album" />
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <span className="truncate text-[15px] font-semibold" dir="auto">{album.album}</span>
        <span className="truncate text-xs text-muted-foreground" dir="auto">{album.artist}</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {[album.year, t('music.label.countSongs', { count: album.song_count })].filter(Boolean).join(' · ')}
        </span>
      </div>
    </Link>
  );
}

export const GRID = 'grid grid-cols-2 gap-x-5 gap-y-7 md:grid-cols-3 xl:grid-cols-5';

export function Skeletons() {
  return <div className={GRID} aria-busy="true">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="aspect-square rounded-2xl" />)}</div>;
}

export default function MusicAlbumsPage() {
  const t = useT();
  const navigate = useNavigate();
  const { can } = usePermissions();
  const mine = useMusicLists('album');
  // 100 tag albums at a time, the rest behind "Load more" (next_cursor).
  const tags = useMusicLibraryPaged({ view: 'albums' });
  const [creating, setCreating] = useState(false);
  const libraryEmpty = useMusicLibraryEmpty();
  const ws = useWorkspace((s) => s.activeId);
  const queryClient = useQueryClient();
  // useMusicLibraryPaged hands back no refetch: read the first page of this view again by its key.
  const retryTags = () => { void queryClient.refetchQueries({ queryKey: [MUSIC_QUERY_ROOT, ws, 'library-paged', { view: 'albums' }] }); };

  const canCreate = can('create_folders');
  const lists: MusicList[] = mine.data ?? [];
  const tagAlbums = tags.items as TagAlbum[];

  const open = (l: MusicList, opts?: { share: boolean }) =>
    navigate(`/music/lists/${encodeURIComponent(l.id)}${opts?.share ? '?share=1' : ''}`);

  return (
    <div className="flex flex-col gap-8 px-4 pt-6 pb-14 sm:px-6 lg:px-10" data-music-page="albums">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t('music.label.albums')}</h1>
        <Button
          onClick={() => setCreating(true)}
          disabled={!canCreate}
          title={canCreate ? undefined : t('music.description.yourRoleCannotMakeAlbums')}
          data-testid="new-album"
        >
          <Plus className="size-4" /> {t('music.action.newAlbum')}
        </Button>
      </header>

      {/* No songs and no albums: one pointer back to Listen now's getting started, not two empty sections. */}
      {libraryEmpty && !mine.isLoading && !mine.isError && lists.length === 0 ? <MusicEmptyLibrary /> : (
        <>
          <section className="flex flex-col gap-4" aria-labelledby="your-albums" data-section="your-albums">
            <h2 id="your-albums" className="text-xl font-semibold">{t('music.heading.yourAlbums')}</h2>
            {mine.isLoading ? (
              <Skeletons />
            ) : mine.isError && !mine.data ? (
              <ErrorState inline icon={Disc3} description={apiErrorMessage(mine.error)} onRetry={() => void mine.refetch()} />
            ) : lists.length === 0 ? (
              <EmptyState
                size="inline"
                icon={Disc3}
                title={t('music.empty.noAlbumsYet')}
                description={t('music.description.noAlbumsYet')}
                secondary={canCreate ? { label: t('music.action.newAlbum'), onClick: () => setCreating(true) } : undefined}
              />
            ) : (
              <div className={GRID} data-testid="album-grid">{lists.map((l) => <ListCard key={l.id} list={l} />)}</div>
            )}
          </section>

          <section className="flex flex-col gap-4" aria-labelledby="tag-albums" data-section="tag-albums">
            <h2 id="tag-albums" className="text-xl font-semibold">{t('music.heading.fromYourSongTags')}</h2>
            {tags.isLoading ? (
              <Skeletons />
            ) : tags.isError ? (
              <ErrorState inline icon={Disc3} onRetry={retryTags} />
            ) : tagAlbums.length === 0 ? (
              <EmptyState size="inline" icon={Disc3} title={t('music.empty.nothingFromYourSongTagsYet')} description={t('music.empty.weBuildTheseFromTheAlbumTagInYourSongFiles')} />
            ) : (
              <div className={GRID} data-testid="tag-album-grid">{tagAlbums.map((a) => <TagAlbumCard key={a.key} album={a} />)}</div>
            )}
            {(tags.hasMore || tags.loadMoreFailed) && (
              <div className="flex flex-col items-center gap-2">
                {tags.loadMoreFailed && <p role="alert" className="text-sm text-muted-foreground">{t('common.error.somethingWentWrong')}</p>}
                <Button variant="outline" onClick={tags.loadMore} disabled={tags.loadingMore} data-testid="more-tag-albums">
                  {tags.loadMoreFailed ? t('common.action.tryAgain') : t('common.action.loadMore')}
                </Button>
              </div>
            )}
          </section>
        </>
      )}

      <AlbumDialog mode="create" open={creating} onOpenChange={setCreating} onSaved={open} />
    </div>
  );
}
