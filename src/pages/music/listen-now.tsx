/**
 * Music > Listen now: the first thing a member sees. A header with the
 * library's counts and Upload music / New album / New playlist; Jump back in
 * (what they played lately, one tap to play); Made for you (four shelves, each
 * opening the Songs page with a filter); the playlists (first eight, with the
 * same All / Shared with me / Only me filters as the Playlists tab); Your
 * albums; and the albums the song tags describe. The sections reuse the cards
 * of the Playlists and Albums tabs.
 *
 * "Most played" counts the member's plays over the last 30 days, so the copy
 * says so rather than promising all time.
 *
 * A library with no songs at all shows no empty sections: the layout shows the
 * getting-started screen on the way in, and once that is closed this page is
 * the compact "No songs yet" with Get started back to it.
 */
import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Disc3, Heart, ListMusic, Loader2, Music, Plus, Sparkles, TrendingUp, Upload } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { AlbumDialog } from '@/components/music/album-dialog';
import { CreatePlaylistDialog } from '@/components/music/create-playlist-dialog';
import { ListCard } from '@/components/music/list-card';
import { ListCover } from '@/components/music/list-cover';
import { libraryIsEmpty, MusicEmptyLibrary } from '@/components/music/music-onboarding';
import { itemToTrack, songTitleOf, songToTrack } from '@/components/music/queue-tracks';
import { apiErrorMessage } from '@/api/client';
import { useMusicHome, useMusicLibrary, useMusicLists } from '@/hooks/use-music';
import { usePermissions } from '@/hooks/use-permissions';
import { formatNumber } from '@/lib/format-locale';
import { useT } from '@/lib/i18n';
import { listItems, type MusicList, type MusicRecent, type TagAlbum } from '@/lib/music-api';
import { audioFilesOnly } from '@/lib/music-upload';
import { toast } from '@/lib/toast';
import { uploadFromPicker } from '@/lib/upload-drop';
import { useMusicPlayer } from '@/stores/music-player';
import { useWorkspace } from '@/stores/workspace';
import type { MessageKey } from '@/i18n/keys';
import { GRID, Skeletons, TagAlbumCard } from './albums';
import { filterLists, TABS, type PlaylistsTab } from './playlists';

const PLAYLISTS_SHOWN = 8;
const ALBUMS_SHOWN = 6;

const SHELVES: { id: 'favourites' | 'recent' | 'top' | 'untagged'; labelKey: MessageKey; captionKey: MessageKey | null; icon: LucideIcon; count: keyof NonNullable<ReturnType<typeof useMusicHome>['data']>['counts'] }[] = [
  { id: 'favourites', labelKey: 'music.label.favourites', captionKey: null, icon: Heart, count: 'favourites' },
  { id: 'recent', labelKey: 'music.label.recentlyAdded', captionKey: 'music.description.addedLast30Days', icon: Sparkles, count: 'recently_added' },
  { id: 'top', labelKey: 'music.label.mostPlayed', captionKey: 'music.description.playedLast30Days', icon: TrendingUp, count: 'most_played' },
  { id: 'untagged', labelKey: 'music.label.missingTags', captionKey: 'music.description.songsWithoutTags', icon: Music, count: 'missing_tags' },
];

function SectionHead({ id, title, to }: { id: string; title: string; to?: string }) {
  const t = useT();
  return (
    <div className="flex items-end justify-between gap-3">
      <h2 id={id} className="text-xl font-semibold">{title}</h2>
      {to && <Link to={to} className="text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">{t('music.action.seeAll')}</Link>}
    </div>
  );
}

export default function MusicListenNowPage() {
  const t = useT();
  const navigate = useNavigate();
  const ws = useWorkspace((s) => s.activeId);
  const { can } = usePermissions();
  const home = useMusicHome();
  const playlists = useMusicLists('playlist');
  const albums = useMusicLists('album');
  const tags = useMusicLibrary({ view: 'albums', limit: ALBUMS_SHOWN });

  const [tab, setTab] = useState<PlaylistsTab>('all');
  const [newAlbum, setNewAlbum] = useState(false);
  const [newPlaylist, setNewPlaylist] = useState(false);
  const [busyTile, setBusyTile] = useState<string | null>(null);
  const upload = useRef<HTMLInputElement>(null);

  const playlistRows: MusicList[] = playlists.data ?? [];
  const albumRows: MusicList[] = albums.data ?? [];
  const tagAlbums = (tags.data?.items ?? []) as TagAlbum[];
  const shownPlaylists = filterLists(playlistRows, tab).slice(0, PLAYLISTS_SHOWN);
  const recent = home.data?.recent ?? [];

  // "Chosen people" in the New album dialog arrives here with share: true, which opens the Share dialog on the new album.
  const open = (l: MusicList, opts?: { share: boolean }) =>
    navigate(`/music/lists/${encodeURIComponent(l.id)}${opts?.share ? '?share=1' : ''}`);

  const play = async (r: MusicRecent) => {
    if (r.kind === 'song') { useMusicPlayer.getState().playQueue([songToTrack(r.song)], 0); return; }
    const key = `list:${r.list.id}`;
    setBusyTile(key);
    try {
      const { items } = await listItems(ws, r.list.id);
      if (items.length > 0) useMusicPlayer.getState().playQueue(items.map((i) => itemToTrack(i, r.list.id)), 0);
    } catch {
      toast.error(t('common.error.somethingWentWrong'));
    } finally {
      setBusyTile(null);
    }
  };

  const onPickUpload = (files: FileList | null) => {
    const picked = files ? Array.from(files) : [];
    if (upload.current) upload.current.value = '';
    const audio = audioFilesOnly(picked);
    if (audio.length > 0) void uploadFromPicker(audio, { workspace_id: ws, folder_id: null });
  };

  const counts = home.data?.counts;
  // The song total comes with Listen now itself: no separate library read for one number.
  const summary = home.data && albums.data && playlists.data
    ? t('music.label.libraryCounts', {
        songs: t('music.label.countSongs', { count: home.data.counts.songs ?? 0 }),
        albums: t('music.label.countAlbums', { count: albumRows.length }),
        playlists: t('music.label.countPlaylists', { count: playlistRows.length }),
      })
    : '';

  if (libraryIsEmpty(home.data)) {
    return <div className="px-4 pt-6 pb-14 sm:px-6 lg:px-10" data-music-page="listen"><MusicEmptyLibrary /></div>;
  }

  return (
    <div className="flex flex-col gap-10 px-4 pt-6 pb-14 sm:px-6 lg:px-10" data-music-page="listen">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t('music.label.listenNow')}</h1>
          <p className="min-h-5 text-sm text-muted-foreground tabular-nums" data-testid="library-counts">{summary}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {can('upload_files') && (
            <>
              <Button variant="outline" onClick={() => upload.current?.click()} data-testid="upload-music">
                <Upload className="size-4" /> {t('music.action.uploadMusic')}
              </Button>
              <input ref={upload} type="file" multiple accept="audio/*" className="sr-only" tabIndex={-1} data-testid="upload-music-input" onChange={(e) => onPickUpload(e.target.files)} />
            </>
          )}
          <Button
            variant="outline"
            onClick={() => setNewAlbum(true)}
            disabled={!can('create_folders')}
            title={can('create_folders') ? undefined : t('music.description.yourRoleCannotMakeAlbums')}
            data-testid="new-album"
          >
            <Disc3 className="size-4" /> {t('music.action.newAlbum')}
          </Button>
          <Button onClick={() => setNewPlaylist(true)} data-testid="new-playlist">
            <Plus className="size-4" /> {t('music.action.newPlaylist')}
          </Button>
        </div>
      </header>

      <section className="flex flex-col gap-4" aria-labelledby="jump-back-in" data-section="jump-back-in">
        <SectionHead id="jump-back-in" title={t('music.heading.jumpBackIn')} />
        {home.isLoading ? (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3" aria-busy="true">{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-16 rounded-xl" />)}</div>
        ) : home.isError && !home.data ? (
          <ErrorState inline icon={Music} description={apiErrorMessage(home.error)} onRetry={() => void home.refetch()} />
        ) : recent.length === 0 ? (
          <EmptyState size="inline" icon={Music} title={t('music.empty.nothingPlayedYet')} description={t('music.description.playSomethingToSeeItHere')} />
        ) : (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {recent.map((r) => {
              const key = r.kind === 'list' ? `list:${r.list.id}` : `song:${r.song.file_id}`;
              const title = r.kind === 'list' ? r.list.title : songTitleOf(r.song);
              const sub = r.kind === 'list' ? (r.list.kind === 'album' ? r.list.artist : t('music.label.playlist')) : r.song.artist;
              return (
                <li key={key}>
                  <button
                    type="button"
                    data-recent={key}
                    aria-label={t('music.accessibility.playSongTitle', { title })}
                    onClick={() => void play(r)}
                    disabled={busyTile === key}
                    className="flex w-full items-center gap-3 rounded-xl border bg-card p-2 pe-4 text-start transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <span className="w-14 shrink-0">
                      {r.kind === 'list'
                        ? <ListCover fileIds={r.list.cover_file_ids} coverFileId={r.list.cover_file_id} size="card" kind={r.list.kind} />
                        : <ListCover fileIds={[r.song.file_id]} size="card" kind="album" />}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm font-semibold" dir="auto">{title}</span>
                      {sub && <span className="truncate text-xs text-muted-foreground" dir="auto">{sub}</span>}
                    </span>
                    {busyTile === key && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-4" aria-labelledby="made-for-you" data-section="made-for-you">
        <SectionHead id="made-for-you" title={t('music.heading.madeForYou')} />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {SHELVES.map((s) => {
            const Icon = s.icon;
            return (
              <Link
                key={s.id}
                to={`/music/songs?filter=${s.id}`}
                data-shelf={s.id}
                className="flex flex-col gap-3 rounded-2xl border bg-card p-4 transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><Icon className="size-5" aria-hidden="true" /></span>
                <span className="flex flex-col gap-0.5">
                  <span className="text-[15px] font-semibold">{t(s.labelKey)}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">{counts ? t('music.label.countSongs', { count: counts[s.count] }) : ' '}</span>
                  {s.captionKey && <span className="text-xs text-muted-foreground">{t(s.captionKey)}</span>}
                </span>
              </Link>
            );
          })}
        </div>
      </section>

      <section className="flex flex-col gap-4" aria-labelledby="playlists" data-section="playlists">
        <SectionHead id="playlists" title={t('music.label.playlists')} to="/music/playlists" />
        <div role="tablist" aria-label={t('music.label.playlists')} className="flex gap-1 overflow-x-auto">
          {TABS.map((x) => (
            <button
              key={x.id}
              type="button"
              role="tab"
              aria-selected={tab === x.id}
              data-tab={x.id}
              onClick={() => setTab(x.id)}
              className={`h-9 shrink-0 rounded-lg px-3.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-ring ${tab === x.id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}
            >
              {t(x.labelKey)}
            </button>
          ))}
        </div>
        {playlists.isLoading ? <Skeletons /> : playlists.isError && !playlists.data ? (
          <ErrorState inline icon={ListMusic} description={apiErrorMessage(playlists.error)} onRetry={() => void playlists.refetch()} />
        ) : shownPlaylists.length === 0 ? (
          <EmptyState
            size="inline"
            icon={ListMusic}
            title={t('music.empty.noPlaylistsYet')}
            description={t('music.description.noPlaylistsYet')}
            secondary={{ label: t('music.action.newPlaylist'), onClick: () => setNewPlaylist(true) }}
          />
        ) : (
          <div className={GRID} data-testid="playlist-grid">{shownPlaylists.map((l) => <ListCard key={l.id} list={l} />)}</div>
        )}
      </section>

      <section className="flex flex-col gap-4" aria-labelledby="your-albums" data-section="your-albums">
        <SectionHead id="your-albums" title={t('music.heading.yourAlbums')} to="/music/albums" />
        {albums.isLoading ? <Skeletons /> : albums.isError && !albums.data ? (
          <ErrorState inline icon={Disc3} description={apiErrorMessage(albums.error)} onRetry={() => void albums.refetch()} />
        ) : albumRows.length === 0 ? (
          <EmptyState
            size="inline"
            icon={Disc3}
            title={t('music.empty.noAlbumsYet')}
            description={t('music.description.noAlbumsYet')}
            secondary={can('create_folders') ? { label: t('music.action.newAlbum'), onClick: () => setNewAlbum(true) } : undefined}
          />
        ) : (
          <div className={GRID}>{albumRows.slice(0, ALBUMS_SHOWN).map((l) => <ListCard key={l.id} list={l} />)}</div>
        )}
      </section>

      <section className="flex flex-col gap-4" aria-labelledby="tag-albums" data-section="tag-albums">
        <SectionHead id="tag-albums" title={t('music.heading.fromYourSongTags')} to="/music/albums" />
        {tags.isLoading ? <Skeletons /> : tags.isError && !tags.data ? (
          <ErrorState inline icon={Disc3} description={apiErrorMessage(tags.error)} onRetry={() => void tags.refetch()} />
        ) : tagAlbums.length === 0 ? (
          <EmptyState size="inline" icon={Disc3} title={t('music.empty.nothingFromYourSongTagsYet')} description={t('music.empty.weBuildTheseFromTheAlbumTagInYourSongFiles')} />
        ) : (
          <div className={GRID}>{tagAlbums.slice(0, ALBUMS_SHOWN).map((a) => <TagAlbumCard key={a.key} album={a} />)}</div>
        )}
      </section>

      <AlbumDialog mode="create" open={newAlbum} onOpenChange={setNewAlbum} onSaved={open} />
      <CreatePlaylistDialog open={newPlaylist} onOpenChange={setNewPlaylist} onCreated={(l) => open(l)} />
    </div>
  );
}
