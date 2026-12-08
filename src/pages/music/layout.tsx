// /music and every page under it: the Files sections bar (with Music lit, as
// /album keeps Album lit) beside the Music section, whose top tabs are Listen
// now, Playlists, Albums, Artists and Songs, each through <Outlet />. The
// detail pages (/music/lists/:id, /music/albums/tags/:key, /music/artists/:key,
// /music/now-playing) have no tab of their own; the tab they belong to stays
// lit. There is no first-visit screen. The player bar is pinned to the bottom
// of the section and keeps playing from page to page.
//
// Music that is not open here (switch off, encrypted workspace, role without
// access_music) says so rather than rendering pages whose every request would
// 404; while the workspace and permissions load it shows the busy state.
import { Suspense } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Music } from 'lucide-react';
import { FilesSidebar } from '@/components/files-sidebar';
import { PlayerBar } from '@/components/music/player-bar';
import { EmptyState } from '@/components/ui/empty-state';
import { useMusicStatus } from '@/hooks/use-music-enabled';
import { filterNavParams, groupNavParams } from '@/lib/files-params';
import { useT } from '@/lib/i18n';
import type { MessageKey } from '@/i18n/keys';

export const MUSIC_TABS: { to: string; labelKey: MessageKey; /** Other path prefixes that keep this tab lit. */ also?: string[] }[] = [
  { to: '/music/listen', labelKey: 'music.label.listenNow' },
  { to: '/music/playlists', labelKey: 'music.label.playlists', also: ['/music/lists/'] },
  { to: '/music/albums', labelKey: 'music.label.albums' },
  { to: '/music/artists', labelKey: 'music.label.artists' },
  { to: '/music/songs', labelKey: 'music.label.songs' },
];

export default function MusicLayout() {
  const t = useT();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const status = useMusicStatus();

  let body;
  if (status === 'loading') {
    body = <div className="p-6" aria-busy="true" data-music-loading />;
  } else if (status === 'off') {
    body = <EmptyState icon={Music} title={t('music.empty.musicIsNotAvailableInThisWorkspace')} />;
  } else {
    body = (
      <div className="flex flex-col min-h-full">
        <nav data-music-tabs aria-label={t('music.label.music')} className="flex items-center gap-1 border-b px-4 sm:px-6 overflow-x-auto shrink-0">
          {MUSIC_TABS.map((tab) => (
            <NavLink
              key={tab.to}
              to={tab.to}
              className={({ isActive }) => {
                const lit = isActive || (tab.also ?? []).some((p) => pathname.startsWith(p));
                return `-mb-px whitespace-nowrap border-b-2 px-3 py-3 text-sm transition-colors ${
                  lit ? 'border-foreground font-semibold text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'
                }`;
              }}
            >
              {t(tab.labelKey)}
            </NavLink>
          ))}
        </nav>
        <div className="flex-1 min-h-0">
          {/* The tab pages are lazy chunks: only this pane waits for one, never the tabs or the Files bar. */}
          <Suspense fallback={null}>
            <Outlet />
          </Suspense>
        </div>
        <PlayerBar />
      </div>
    );
  }

  return (
    <div className="flex h-full overflow-hidden">
      <FilesSidebar
        onFilterChange={(filter) => navigate(`/files?${filterNavParams(new URLSearchParams(), filter)}`)}
        onFavouriteClick={() => navigate('/files')}
        onGroupClick={(groupId) => navigate(`/files?${groupNavParams(new URLSearchParams(), groupId)}`)}
      />
      <div className="flex-1 min-w-0 overflow-y-auto">{body}</div>
    </div>
  );
}
