// /music and every page under it: the Files sections bar (with Music lit, as
// /album keeps Album lit) beside the Music section, whose top tabs are Listen
// now, Playlists, Albums, Artists and Songs, each through <Outlet />. The
// detail pages (/music/lists/:id, /music/albums/tags/:key, /music/artists/:key,
// /music/now-playing) have no tab of their own; the tab they belong to stays
// lit. The player bar is pinned to the bottom of the section and keeps playing
// from page to page.
//
// The intro (components/music/music-onboarding, the Vault intro's sibling)
// shows in place of the tabs on the way in (/music, /music/listen) until its
// Listen now is pressed once in this workspace on this device
// (lib/music-intro-seen.ts), whatever the library holds. A deep link to any
// other Music page opens that page. `?intro=1` (the empty tabs' "Get started")
// opens it on purpose.
//
// Music that is not open here (switch off, encrypted workspace, role without
// access_music) says so rather than rendering pages whose every request would
// 404; while the workspace and permissions load it shows the busy state. A
// permission map that failed to load is not "off": it shows the error state
// with a retry that refetches the map.
import { Suspense } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Music } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { FilesSidebar } from '@/components/files-sidebar';
import { PlayerBar } from '@/components/music/player-bar';
import { MusicOnboarding } from '@/components/music/music-onboarding';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { useMusicStatus } from '@/hooks/use-music-enabled';
import { permissionsQueryKey } from '@/hooks/use-permissions';
import { filterNavParams, groupNavParams } from '@/lib/files-params';
import { useT } from '@/lib/i18n';
import { useMusicIntroSeen } from '@/lib/music-intro-seen';
import type { MessageKey } from '@/i18n/keys';
import { useWorkspace } from '@/stores/workspace';

/** Whether this location is the way into Music (where the getting-started screen may show). */
export function isMusicEntry(pathname: string): boolean {
  const p = pathname.replace(/\/+$/, '');
  return p === '/music' || p === '/music/listen';
}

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
  const { pathname, search } = useLocation();
  const status = useMusicStatus();
  const wsId = useWorkspace((s) => s.activeId);
  const queryClient = useQueryClient();
  const [seen, markSeen] = useMusicIntroSeen(wsId);
  const entry = isMusicEntry(pathname);
  const asked = entry && new URLSearchParams(search).get('intro') === '1';
  const showIntro = status === 'on' && !!wsId && entry && (asked || !seen);

  // Listen now is the one way out: it counts as seen and lands on Listen now.
  const listenNow = () => {
    markSeen();
    if (asked) navigate('/music/listen', { replace: true });
  };

  let body;
  if (status === 'loading') {
    body = <div className="p-6" aria-busy="true" data-music-loading />;
  } else if (status === 'error') {
    body = <ErrorState icon={Music} cards="rows" onRetry={() => { void queryClient.refetchQueries({ queryKey: permissionsQueryKey(wsId ?? '') }); }} />;
  } else if (status === 'off') {
    body = <EmptyState icon={Music} cards="rows" title={t('music.empty.musicIsNotAvailableInThisWorkspace')} />;
  } else if (showIntro) {
    body = <MusicOnboarding key={wsId} wsId={wsId} onListenNow={listenNow} />;
  } else {
    body = (
      <div className="flex flex-col min-h-full">
        <nav data-music-tabs aria-label={t('music.label.music')} className="flex items-center gap-1 border-b px-4 sm:px-6 overflow-x-auto overflow-y-hidden shrink-0">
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
