// Music > Playlists: the playlists the member can see under All / Shared with me / Only me (the
// same rules as the Album page), as a grid of cards, and a "New playlist" button.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ListMusic, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiErrorMessage } from '@/api/client';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { ListCard } from '@/components/music/list-card';
import { CreatePlaylistDialog } from '@/components/music/create-playlist-dialog';
import { MusicEmptyLibrary, useMusicLibraryEmpty } from '@/components/music/music-onboarding';
import { isOnlyMine } from '@/components/music/chips';
import { useMusicLists } from '@/hooks/use-music';
import type { MusicList } from '@/lib/music-api';
import { useT } from '@/lib/i18n';
import type { MessageKey } from '@/i18n/keys';

export type PlaylistsTab = 'all' | 'shared' | 'mine';

export const TABS: { id: PlaylistsTab; labelKey: MessageKey }[] = [
  { id: 'all', labelKey: 'common.label.all' },
  { id: 'shared', labelKey: 'vault.label.sharedWithMe' },
  { id: 'mine', labelKey: 'album.label.onlyMe' },
];

export function filterLists(lists: MusicList[], tab: PlaylistsTab): MusicList[] {
  if (tab === 'shared') return lists.filter((l) => l.access !== 'owner');
  if (tab === 'mine') return lists.filter(isOnlyMine);
  return lists;
}

export default function MusicPlaylistsPage() {
  const t = useT();
  const navigate = useNavigate();
  const lists = useMusicLists('playlist');
  const libraryEmpty = useMusicLibraryEmpty();
  const [tab, setTab] = useState<PlaylistsTab>('all');
  const [creating, setCreating] = useState(false);

  const all = lists.data ?? [];
  const shown = filterLists(all, tab);

  return (
    <div className="flex flex-col gap-6 px-4 pt-6 pb-14 sm:px-6 lg:px-10" data-music-page="playlists">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t('music.label.playlists')}</h1>
          <p className="min-h-5 text-sm text-muted-foreground tabular-nums">{lists.data ? t('music.label.countPlaylists', { count: all.length }) : ''}</p>
        </div>
        <Button onClick={() => setCreating(true)} data-testid="new-playlist">
          <Plus className="size-4" /> {t('music.action.newPlaylist')}
        </Button>
      </header>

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

      {lists.isLoading ? (
        <div className="grid grid-cols-2 gap-5 md:grid-cols-3 xl:grid-cols-5" aria-busy="true">
          {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="aspect-square rounded-2xl" />)}
        </div>
      ) : lists.isError && !lists.data ? (
        <ErrorState icon={ListMusic} cards="rows" title={t('music.error.weCouldNotLoadYourPlaylists')} description={apiErrorMessage(lists.error)} onRetry={() => void lists.refetch()} />
      ) : all.length === 0 && libraryEmpty ? (
        <MusicEmptyLibrary />
      ) : shown.length === 0 ? (
        <EmptyState
          icon={ListMusic}
          title={t('music.empty.noPlaylistsYet')}
          description={tab === 'all' ? t('music.description.noPlaylistsYet') : undefined}
          cards="rows"
          primary={tab === 'all' ? { label: t('music.action.newPlaylist'), onClick: () => setCreating(true), icon: Plus } : undefined}
        />
      ) : (
        <div className="grid grid-cols-2 gap-x-5 gap-y-7 md:grid-cols-3 xl:grid-cols-5" data-testid="playlist-grid">
          {shown.map((l) => <ListCard key={l.id} list={l} />)}
        </div>
      )}

      <CreatePlaylistDialog open={creating} onOpenChange={setCreating} onCreated={(l) => navigate(`/music/lists/${encodeURIComponent(l.id)}`)} />
    </div>
  );
}
