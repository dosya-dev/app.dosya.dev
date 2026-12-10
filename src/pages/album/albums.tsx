// Album > Albums: the "Made for you" tiles (Favourites, Videos, Live,
// Screenshots: each opens the Photos timeline with that chip on), then the
// albums the member can see under All / Shared with me / Only me, and a
// "New album" button for roles that may create folders (an album makes its
// own folder). Workspace owners and admins also see albums whose creator
// left, with Take over.
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Clapperboard, Heart, Images, Lock, Plus, ScanLine, Sparkles, SquareLibrary } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { apiErrorMessage } from '@/api/client';
import { Skeleton } from '@/components/ui/skeleton';
import { FilePreviewImage } from '@/components/file-preview-image';
import { CreateAlbumDialog } from '@/components/album/create-album-dialog';
import { LayoutBadge } from '@/components/album/layout-badge';
import { LAYOUT_ICON } from '@/components/album/layout-cards';
import { FormerMembersSection } from '@/components/album/former-members-section';
import { initialsOf } from '@/components/album/members-dialog';
import { useAlbums } from '@/hooks/use-albums';
import { usePermissions } from '@/hooks/use-permissions';
import type { AlbumSummary } from '@/lib/album-api';
import { ALBUM_LAYOUTS, layoutOf, type AlbumLayout } from '@/lib/album-layout';
import { formatNumber } from '@/lib/format-locale';
import { dateRange } from '@/lib/album-summary';
import { plural } from '@/lib/library-request';
import { useT } from '@/lib/i18n';
import type { MessageKey } from '@/i18n/keys';
import { useSession } from '@/stores/session';
import { useWorkspace } from '@/stores/workspace';

export type AlbumsTab = 'all' | 'shared' | 'mine';

const TABS: { id: AlbumsTab; labelKey: MessageKey }[] = [
  { id: 'all', labelKey: 'common.label.all' },
  { id: 'shared', labelKey: 'vault.label.sharedWithMe' },
  { id: 'mine', labelKey: 'album.label.onlyMe' },
];

/** Workspace roles that may take over albums from people who left (the server's WORKSPACE_ADMIN_ROLES). */
const ADMIN_ROLES = new Set(['role_owner', 'role_admin']);

const SMART: { filter: string; labelKey: MessageKey; icon: typeof Heart }[] = [
  { filter: 'favourites', labelKey: 'common.label.favourites', icon: Heart },
  { filter: 'videos', labelKey: 'common.label.videos', icon: Clapperboard },
  { filter: 'live', labelKey: 'album.label.live', icon: Sparkles },
  { filter: 'screenshots', labelKey: 'album.label.screenshots', icon: ScanLine },
];

const KIND_CHIP_KEY: Record<AlbumLayout, MessageKey> = {
  gallery: 'album.label.kindsGalleries',
  trip: 'album.label.kindsTrips',
  story: 'album.label.kindsStories',
  board: 'album.label.kindsBoards',
};

/** `?kind=` to a kind, or null (All) for a missing or unknown value. */
export function kindFromParam(v: string | null): AlbumLayout | null {
  return (ALBUM_LAYOUTS as readonly string[]).includes(v ?? '') ? (v as AlbumLayout) : null;
}

/** Private: the member's own album with nobody else on it. */
export const isOnlyMine = (a: AlbumSummary) => a.access === 'owner' && !a.is_shared;

export function filterAlbums(albums: AlbumSummary[], tab: AlbumsTab): AlbumSummary[] {
  if (tab === 'shared') return albums.filter((a) => a.access !== 'owner');
  if (tab === 'mine') return albums.filter(isOnlyMine);
  return albums;
}

function AlbumCard({ album }: { album: AlbumSummary }) {
  const t = useT();
  const range = dateRange(album.from, album.to);
  return (
    <Link
      to={`/album/${encodeURIComponent(album.id)}`}
      data-album={album.id}
      className="group flex flex-col gap-2.5 rounded-2xl focus-visible:outline-3 focus-visible:outline-offset-4 focus-visible:outline-green-500"
    >
      <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-muted">
        <LayoutBadge layout={layoutOf(album)} overlay className="absolute start-2.5 top-2.5 z-10" />
        {album.cover ? (
          <FilePreviewImage
            fileId={album.cover.file_id}
            fileName="cover.jpg"
            size={512}
            className="size-full object-cover transition-[filter] group-hover:brightness-105"
            fallback={<div className="flex size-full items-center justify-center"><Images className="size-8 text-muted-foreground" /></div>}
          />
        ) : (
          <div className="flex size-full items-center justify-center"><Images className="size-8 text-muted-foreground" /></div>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <span className="truncate text-[15px] font-semibold" dir="auto">{album.title}</span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground tabular-nums">
          <span>{plural('photos', album.count)}</span>
          {range && <span>· {range}</span>}
          {isOnlyMine(album) ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 font-semibold text-foreground/80" data-tag="private">
              <Lock className="size-3" /> {t('album.label.onlyYouSeeThisAlbum')}
            </span>
          ) : album.is_shared || album.access !== 'owner' ? (
            <span className="inline-flex items-center gap-1.5" data-tag="shared">
              {album.access !== 'owner' && album.owner_name && (
                <span className="flex size-5 items-center justify-center rounded-full bg-blue-500/15 text-[10px] font-semibold text-blue-700 dark:text-blue-300" title={album.owner_name}>
                  {initialsOf(album.owner_name)}
                </span>
              )}
              <span className="rounded-full bg-blue-500/10 px-2 py-0.5 font-semibold text-blue-800 dark:text-blue-200">
                {t('album.label.shared')}{album.member_count > 0 ? ` · ${formatNumber(album.member_count)}` : ''}
              </span>
            </span>
          ) : null}
        </span>
      </div>
    </Link>
  );
}

export default function AlbumsPage() {
  const t = useT();
  const navigate = useNavigate();
  const albums = useAlbums();
  const { can } = usePermissions();
  const wsId = useWorkspace((s) => s.activeId);
  const roleId = useSession((s) => s.workspaces?.find((w) => w.id === wsId)?.role_id ?? null);
  const [tab, setTab] = useState<AlbumsTab>('all');
  const [creating, setCreating] = useState(false);
  const [params, setParams] = useSearchParams();
  const kind = kindFromParam(params.get('kind'));
  const setKind = (k: AlbumLayout | null) => {
    const next = new URLSearchParams(params);
    if (k) next.set('kind', k); else next.delete('kind');
    setParams(next, { replace: true });
  };

  const all = albums.data ?? [];
  const inTab = filterAlbums(all, tab);
  const shown = kind ? inTab.filter((a) => layoutOf(a) === kind) : inTab;
  const kindCount = (k: AlbumLayout) => inTab.filter((a) => layoutOf(a) === k).length;
  const canCreate = can('create_folders');
  // An empty kind chip carries its own New album in the empty state: the header's steps aside so there is one.
  const emptyKind = !!kind && !!albums.data && !albums.isError && shown.length === 0;

  return (
    <div className="flex flex-col gap-8 px-4 pt-6 pb-14 sm:px-6 lg:px-10">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t('album.label.albums')}</h1>
          <p className="min-h-5 text-sm text-muted-foreground tabular-nums">{albums.data ? t('album.label.countAlbums', { count: all.length }) : ''}</p>
        </div>
        {canCreate && !emptyKind && (
          <Button onClick={() => setCreating(true)} data-testid="new-album">
            <Plus className="size-4" /> {t('album.action.newAlbum')}
          </Button>
        )}
      </header>

      <section className="flex flex-col gap-3" aria-labelledby="album-made-for-you">
        <h2 id="album-made-for-you" className="text-lg font-semibold">{t('album.heading.madeForYou')}</h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {SMART.map((s) => (
            <Link
              key={s.filter}
              to={`/album/photos?filter=${s.filter}`}
              data-smart={s.filter}
              className="flex items-center gap-3 rounded-2xl border p-3 transition-colors hover:border-foreground/25 hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-500"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-foreground">
                <s.icon className="size-5" />
              </span>
              <span className="truncate text-sm font-semibold">{t(s.labelKey)}</span>
            </Link>
          ))}
        </div>
      </section>

      {roleId && ADMIN_ROLES.has(roleId) && <FormerMembersSection />}

      <section className="flex flex-col gap-4">
        <div role="tablist" aria-label={t('album.label.albums')} className="flex gap-1 overflow-x-auto">
          {TABS.map((x) => (
            <button
              key={x.id}
              type="button"
              role="tab"
              aria-selected={tab === x.id}
              data-tab={x.id}
              onClick={() => setTab(x.id)}
              className={`h-9 shrink-0 rounded-lg px-3.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-green-500 ${tab === x.id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}
            >
              {t(x.labelKey)}
            </button>
          ))}
        </div>

        <div role="group" aria-label={t('album.label.albumKind')} className="flex gap-2 overflow-x-auto pb-1">
          {([null, ...ALBUM_LAYOUTS] as (AlbumLayout | null)[]).map((k) => {
            const on = kind === k;
            const Icon = k ? LAYOUT_ICON[k] : Images;
            return (
              <button
                key={k ?? 'all'}
                type="button"
                aria-pressed={on}
                data-kind-chip={k ?? 'all'}
                onClick={() => setKind(k)}
                className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-green-500 ${
                  on ? 'border-foreground bg-foreground text-background' : 'text-foreground/80 hover:bg-muted'
                }`}
              >
                <Icon className="size-3.5" aria-hidden="true" />
                {t(k ? KIND_CHIP_KEY[k] : 'common.label.all')}
                <span className={`tabular-nums ${on ? 'opacity-70' : 'text-muted-foreground'}`}>{formatNumber(k ? kindCount(k) : inTab.length)}</span>
              </button>
            );
          })}
        </div>

        {albums.isLoading ? (
          <div className="grid grid-cols-2 gap-5 md:grid-cols-3 xl:grid-cols-4" aria-busy="true">
            {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="aspect-[4/3] rounded-2xl" />)}
          </div>
        ) : albums.isError ? (
          <ErrorState icon={SquareLibrary} cards="photos" description={apiErrorMessage(albums.error)} onRetry={() => { void albums.refetch(); }} />
        ) : shown.length === 0 ? (
          <EmptyState
            icon={SquareLibrary}
            cards="photos"
            title={kind ? t('album.empty.noAlbumsOfKind', { kind }) : t('album.empty.noAlbumsYet')}
            description={t('album.empty.gatherPhotosFromAnyDayOrTripInOneAlbum')}
            primary={kind && canCreate ? { label: t('album.action.newAlbum'), onClick: () => setCreating(true), icon: Plus, testId: 'new-album-empty' } : undefined}
          />
        ) : (
          <div className="grid grid-cols-2 gap-x-5 gap-y-7 md:grid-cols-3 xl:grid-cols-4" data-testid="album-grid">
            {shown.map((a) => <AlbumCard key={a.id} album={a} />)}
          </div>
        )}
      </section>

      <CreateAlbumDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={(album) => navigate(`/album/${encodeURIComponent(album.id)}`)}
      />
    </div>
  );
}
