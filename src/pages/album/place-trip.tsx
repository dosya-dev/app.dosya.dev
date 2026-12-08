// Album > Places > one trip: the trip's title and dates, then one section per
// place ("Kaş · 12–15 Jul") in the order the server sends them. Each section
// is drawn with the Album Timeline (its day blocks and the Library's own
// tiles), open-only: no selection here. A tile opens the file viewer, whose
// previous and next walk the whole trip, across sections. Above the sections
// a route map (components/album/trip-route-map) numbers each place, and each
// section heading carries its number.
import { useCallback, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertCircle, Archive, ArrowLeft, ImagePlus, Images, MapPin, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { FileViewer } from '@/components/file-viewer';
import { Timeline } from '@/components/album/timeline';
import { TripRouteMap, type RouteStop } from '@/components/album/trip-route-map';
import { ApiError } from '@/api/client';
import { useArchivePhotos, usePlaceTrip } from '@/hooks/use-albums';
import { useFileContextActions } from '@/hooks/use-file-context-actions';
import { AddToAlbumDialog } from '@/components/album/add-to-album-dialog';
import { isAlbumNotEnabled } from '@/lib/album-api';
import { useFavouriteFiles } from '@/hooks/use-favourite-files';
import type { AlbumPlaceSection, TripSection } from '@/lib/album-api';
import { plural, type LibraryItem, type MonthGroup } from '@/lib/library-request';
import { useT } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { useWorkspace } from '@/stores/workspace';
import { placeName, sectionRange, tripRange, tripTitle } from './places';

const EMPTY_SET = new Set<string>();
const noop = () => {};

/** One place section as a Timeline group: the heading is "Kaş · 12–15 Jul", numbered as on the map when there is one. */
function sectionGroup(s: TripSection, index: number, unnamed: string, numbered: boolean): MonthGroup {
  // An index, not the server key: the Timeline builds element ids from it.
  return {
    key: `place-${index}`, label: `${placeName(s, unnamed)} · ${sectionRange(s.from_day, s.to_day)}`, files: s.items, count: s.items.length,
    ...(numbered ? { marker: String(index + 1) } : {}),
  };
}

/** The sections as map stops, in the same order (the order the trip reached them). Sections without a point (an older API) are left off. Also an album's Trip layout. */
export function routeStops(sections: AlbumPlaceSection[], unnamed: string): RouteStop[] {
  return sections
    .filter((s) => Number.isFinite(s.latitude) && Number.isFinite(s.longitude))
    .map((s) => ({ name: placeName(s, unnamed), detail: sectionRange(s.from_day, s.to_day), latitude: s.latitude, longitude: s.longitude }));
}

export default function PlaceTripPage() {
  const { tripId } = useParams<{ tripId: string }>();
  const wsId = useWorkspace((s) => s.activeId);
  // Keyed, so the open viewer never carries over to another trip or workspace.
  return <Trip key={`${wsId}|${tripId ?? ''}`} wsId={wsId} tripId={tripId ?? ''} />;
}

function Trip({ wsId, tripId }: { wsId: string; tripId: string }) {
  const t = useT();
  const trip = usePlaceTrip(tripId || null);
  const favourites = useFavouriteFiles();
  const [viewing, setViewing] = useState<LibraryItem | null>(null);

  const sections = useMemo(() => trip.data?.sections ?? [], [trip.data]);
  const files = useMemo(() => sections.flatMap((s) => s.items), [sections]);
  const unnamed = t('album.label.unnamedPlace');
  const stops = useMemo(() => routeStops(sections, unnamed), [sections, unnamed]);
  // Numbers only make sense next to the map: every section must be on it.
  const numbered = stops.length > 0 && stops.length === sections.length;

  const onOpen = useCallback((f: LibraryItem) => {
    // A locked file opens from Files, where its unlock prompt lives.
    if (f.lock_mode === 'full_lock') return;
    setViewing(f);
  }, []);
  // The Files right-click menu, plus Add to album and Archive for the one tile (no selection here).
  const archive = useArchivePhotos();
  const [albumIds, setAlbumIds] = useState<string[] | null>(null);
  const menu = useFileContextActions({
    files,
    onView: onOpen,
    extraItems: (f) => [
      { label: t('album.action.addToAlbum'), icon: <ImagePlus />, onClick: () => setAlbumIds([f.id]) },
      {
        label: t('album.action.archive'), icon: <Archive />, disabled: archive.isPending,
        onClick: () => archive.mutate({ fileIds: [f.id] }, { onError: () => toast.error(t('common.error.somethingWentWrong')) }),
      },
    ],
  });
  const onFavourite = (id: string) => {
    favourites.toggle(id).catch(() => toast.error(t('common.error.somethingWentWrong'), t('files.error.couldNotUpdateFavourites')));
  };

  const back = (
    <Link
      to="/album/places"
      data-testid="back-to-places"
      className="inline-flex w-fit items-center gap-1.5 rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-500"
    >
      <ArrowLeft className="size-4 rtl:-scale-x-100" /> {t('album.label.places')}
    </Link>
  );

  // 404 is "this trip has changed" - unless Album itself is off here.
  const off = isAlbumNotEnabled(trip.error);
  const gone = !off && trip.error instanceof ApiError && trip.error.status === 404;

  let body;
  if (trip.isLoading) {
    body = (
      <div className="flex flex-col gap-4" aria-busy="true">
        <Skeleton className="h-9 w-64 rounded-lg" />
        <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-1 sm:grid-cols-[repeat(auto-fill,minmax(168px,1fr))]">
          {Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="aspect-square rounded-md" />)}
        </div>
      </div>
    );
  } else if (off) {
    body = <EmptyState icon={Images} title={t('album.empty.albumIsNotAvailableInThisWorkspace')} />;
  } else if (gone || (trip.data && sections.length === 0)) {
    body = <EmptyState icon={MapPin} title={t('album.empty.thisTripIsNoLongerHere')} />;
  } else if (trip.error || !trip.data) {
    body = (
      <div className="flex flex-col items-center justify-center py-20 text-center">
        <AlertCircle className="mb-4 size-12 text-destructive/40" />
        <p className="mb-3 text-sm font-medium">{t('common.error.somethingWentWrong')}</p>
        <Button variant="outline" size="sm" onClick={() => void trip.refetch()}><RefreshCw className="size-3" /> {t('common.action.tryAgain')}</Button>
      </div>
    );
  } else {
    const info = trip.data.trip;
    body = (
      <>
        <header className="flex flex-col gap-1">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl" dir="auto">{tripTitle(info, t('album.label.unnamedPlace'))}</h1>
          <p className="text-sm text-muted-foreground tabular-nums">
            {tripRange(info.from_day, info.to_day)} · {plural('media', info.count)}
          </p>
        </header>
        {numbered && <TripRouteMap stops={stops} />}
        <div className="flex flex-col gap-12">
          {sections.map((s, i) => (
            <div key={s.key} data-place-section={s.key}>
              <Timeline
                months={[sectionGroup(s, i, unnamed, numbered)]}
                kind="media"
                selected={EMPTY_SET}
                favourites={favourites.ids}
                activeId={viewing?.id ?? null}
                selectable={false}
                onOpen={onOpen}
                onToggleSelect={noop}
                onSelectMany={noop}
                onFavourite={onFavourite}
                onContextMenu={menu.onContextMenu}
              />
            </div>
          ))}
        </div>
      </>
    );
  }

  return (
    <div className="flex flex-col gap-6 px-4 pt-6 pb-10 sm:px-6 lg:px-10">
      {back}
      {body}
      {menu.element}
      <AddToAlbumDialog open={albumIds !== null} fileIds={albumIds ?? []} onOpenChange={(o) => { if (!o) setAlbumIds(null); }} onDone={() => setAlbumIds(null)} />
      {viewing && (
        <FileViewer
          file={viewing}
          files={files}
          workspaceId={wsId}
          onClose={() => setViewing(null)}
          onNavigate={(f) => setViewing(f as LibraryItem)}
          onRefresh={() => void trip.refetch()}
          archiveMode="archive"
          actions={{ isFavourite: favourites.ids.has(viewing.id), onToggleFavourite: (f) => onFavourite(f.id) }}
        />
      )}
    </div>
  );
}
