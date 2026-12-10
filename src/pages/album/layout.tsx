// /album and every page under it: the Files sections bar (with Album lit, as
// /personas and /map keep it) beside the Album section, whose top tabs are
// Albums (/album itself, and one album at /album/:id), Photos, People, Places
// and Archive, each through <Outlet />. People
// (/album/people) is the Personas body (pages/personas/people.tsx) inside
// this shell: the Personas first run until the Vault passphrase is set, then
// the people grid.
//
// The first-visit screen (onboarding.tsx) shows in place of the tabs only on
// the way in: /album itself (the Files bar's Album row goes there). A deep
// link such as /album/:id always opens its page, and any Album page counts as the
// visit, so the screen never comes back after one. It is per workspace.
// Album that is not open here (switch off, encrypted workspace) says so
// rather than rendering pages whose every request would 404; while the
// workspace and permissions are still loading it shows the loading state, and
// when the permission map failed to load it shows an error with Try again
// (nobody knows yet whether Album is open, so it never says "not available").
import { Suspense, useEffect, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Images } from 'lucide-react';
import { FilesSidebar } from '@/components/files-sidebar';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { useAlbumStatus } from '@/hooks/use-album-enabled';
import { permissionsQueryKey } from '@/hooks/use-permissions';
import { filterNavParams, groupNavParams } from '@/lib/files-params';
import { useT } from '@/lib/i18n';
import type { MessageKey } from '@/i18n/keys';
import { useWorkspace } from '@/stores/workspace';
import { AlbumOnboarding } from './onboarding';

/** localStorage flag: this browser has seen (or dismissed) the first-visit screen in workspace `ws`. */
export const albumOnboardedKey = (ws: string) => `dosya.album.onboarded.${ws}`;

function readOnboarded(ws: string): boolean {
  try {
    return localStorage.getItem(albumOnboardedKey(ws)) === '1';
  } catch {
    // Storage blocked: treat as seen, so the screen never traps anyone.
    return true;
  }
}

function writeOnboarded(ws: string): void {
  try {
    localStorage.setItem(albumOnboardedKey(ws), '1');
  } catch {
    // Private window or full quota: the screen comes back next visit, nothing worse.
  }
}

/** Whether this location is the way into Album (where the first-visit screen may show): /album itself. */
export function isAlbumEntry(pathname: string): boolean {
  return pathname.replace(/\/+$/, '') === '/album';
}

export const ALBUM_TABS: { to: string; labelKey: MessageKey; load: () => Promise<unknown> }[] = [
  { to: '/album', labelKey: 'album.label.albums', load: () => import('./albums') },
  { to: '/album/photos', labelKey: 'common.heading.photos', load: () => import('./photos') },
  { to: '/album/people', labelKey: 'album.label.people', load: () => import('./people') },
  { to: '/album/places', labelKey: 'album.label.places', load: () => import('./places') },
  { to: '/album/archive', labelKey: 'album.label.archive', load: () => import('./archive') },
];

/**
 * Fetch a tab's chunk ahead of the click. The same specifiers as the router's
 * lazy imports, so this warms the very module the route will render; a failed
 * fetch is ignored here and surfaces (with its reload path) when the route
 * itself asks.
 */
function preloadTab(tab: (typeof ALBUM_TABS)[number]): void {
  tab.load().catch(() => {});
}

/** What the tab pane shows while a tab's chunk downloads: the page's heading and a grid of tiles, not a blank pane. */
export function AlbumTabSkeleton() {
  return (
    <div className="flex flex-col gap-7 px-4 pt-6 pb-14 sm:px-6 lg:px-10" aria-busy="true" data-album-tab-loading>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-9 w-44 rounded-lg" />
        <Skeleton className="h-4 w-24 rounded" />
      </div>
      <div className="grid grid-cols-2 gap-5 md:grid-cols-3 xl:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="flex flex-col gap-2">
            <Skeleton className="aspect-[4/3] rounded-2xl" />
            <Skeleton className="h-4 w-3/5 rounded" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** The first path segment of every tab other than Albums: anything else under /album is one album. */
const OTHER_TAB_SEGMENTS = new Set(ALBUM_TABS.filter((tab) => tab.to !== '/album').map((tab) => tab.to.split('/')[2]));

/**
 * Which tab a path lights. Albums owns /album and /album/:id (one album);
 * every other tab owns its own path and what is under it.
 */
export function activeAlbumTab(pathname: string): string {
  const segment = pathname.replace(/\/+$/, '').split('/')[2];
  if (!segment || !OTHER_TAB_SEGMENTS.has(segment)) return '/album';
  return `/album/${segment}`;
}

export default function AlbumLayout() {
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();
  const wsId = useWorkspace((s) => s.activeId);
  const status = useAlbumStatus();
  const queryClient = useQueryClient();
  // Bumped when the screen is finished, so the read below runs again.
  const [, setSeen] = useState(0);
  const onboarded = readOnboarded(wsId);
  const entry = isAlbumEntry(location.pathname);
  const activeTab = activeAlbumTab(location.pathname);
  const showIntro = status === 'on' && !onboarded && entry;

  // Warm every tab's chunk once the browser is idle, so the first click on
  // People, Places or Archive doesn't wait on a download.
  const tabsShown = status === 'on' && !showIntro;
  useEffect(() => {
    if (!tabsShown) return;
    const run = () => ALBUM_TABS.forEach(preloadTab);
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(run, { timeout: 2000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(run, 300);
    return () => window.clearTimeout(id);
  }, [tabsShown]);

  // Any Album page other than the way in counts as the first visit.
  useEffect(() => {
    if (status === 'on' && !entry && wsId && !readOnboarded(wsId)) writeOnboarded(wsId);
  }, [status, entry, wsId]);

  const finish = () => {
    writeOnboarded(wsId);
    setSeen((n) => n + 1);
    navigate('/album/photos');
  };

  let body;
  if (status === 'loading') {
    body = <div className="p-6" aria-busy="true" data-album-loading />;
  } else if (status === 'error') {
    body = <ErrorState onRetry={() => { void queryClient.refetchQueries({ queryKey: permissionsQueryKey(wsId ?? '') }); }} />;
  } else if (status === 'off') {
    body = <EmptyState icon={Images} title={t('album.empty.albumIsNotAvailableInThisWorkspace')} />;
  } else if (showIntro) {
    body = <AlbumOnboarding key={wsId} wsId={wsId} onShow={finish} />;
  } else {
    body = (
      <div className="flex flex-col min-h-full">
        {/* The underline is an ::after bar, not a border: index.css colours every border
            with an unlayered rule that Tailwind's border colour classes can't beat. */}
        <nav
          data-album-tabs
          aria-label={t('album.label.album')}
          className="sticky top-0 z-20 flex h-14 shrink-0 items-stretch gap-1 overflow-x-auto border-b bg-background/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/80 sm:px-6 lg:px-8"
        >
          {ALBUM_TABS.map((tab) => {
            const active = activeTab === tab.to;
            return (
              <Link
                key={tab.to}
                to={tab.to}
                aria-current={active ? 'page' : undefined}
                onMouseEnter={() => preloadTab(tab)}
                onFocus={() => preloadTab(tab)}
                className={`relative flex items-center whitespace-nowrap rounded-md px-3.5 text-[15px] transition-colors after:absolute after:inset-x-3 after:bottom-0 after:h-[3px] after:rounded-t-full after:transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-green-500 ${
                  active
                    ? 'font-semibold text-foreground after:bg-foreground'
                    : 'font-medium text-foreground/70 after:bg-transparent hover:text-foreground hover:after:bg-foreground/20'
                }`}
              >
                {t(tab.labelKey)}
              </Link>
            );
          })}
        </nav>
        <div className="flex-1 min-h-0">
          {/* The tab pages are lazy chunks: only this pane waits for one (behind a skeleton), never the tabs or the Files bar.
              Keyed by tab: router navigations are transitions, and in a transition React keeps an
              already-shown boundary's old page up rather than its fallback, so the click would look
              dead until the chunk landed. A fresh boundary per tab shows the skeleton at once. */}
          <Suspense key={activeTab} fallback={<AlbumTabSkeleton />}>
            <Outlet />
          </Suspense>
        </div>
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
