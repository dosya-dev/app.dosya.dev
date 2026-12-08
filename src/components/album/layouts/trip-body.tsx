// An album drawn as a Trip: the route map numbering each place in the order
// the album's photos reached it, then one Timeline section per place under
// the same number, then "No location" last (no number, no map stop) holding
// every photo without a location, so nothing is dropped. With no geotagged
// photo there is no map and every photo sits under "No location".
import { useEffect, useMemo } from 'react';
import { AlertCircle, Images } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Timeline } from '@/components/album/timeline';
import { TripRouteMap } from '@/components/album/trip-route-map';
import { useAlbumPlaces } from '@/hooks/use-albums';
import { PLACES_MAX_ITEMS, type AlbumPlaceSection } from '@/lib/album-api';
import { KIND_COPY, type LibraryItem, type MonthGroup } from '@/lib/library-request';
import { formatNumber } from '@/lib/format-locale';
import { useT } from '@/lib/i18n';
import { placeName, sectionRange } from '@/pages/album/places';
import { routeStops } from '@/pages/album/place-trip';
import type { AlbumBodyProps } from './types';

/** The Timeline group key of the no-location section. */
export const NO_LOCATION_KEY = 'no-location';

const EMPTY: LibraryItem[] = [];

/** One place as a Timeline group, numbered as on the map when every place is on it. */
function placeGroup(s: AlbumPlaceSection, index: number, unnamed: string, numbered: boolean): MonthGroup {
  // An index, not the server key: the Timeline builds element ids from it.
  return {
    key: `place-${index}`, label: `${placeName(s, unnamed)} · ${sectionRange(s.from_day, s.to_day)}`, files: s.items, count: s.items.length,
    ...(numbered ? { marker: String(index + 1) } : {}),
  };
}

export function TripBody({
  albumId, selected, selectable, favourites, activeId, onOpen, onToggleSelect, onSelectMany, onFavourite, onContextMenu, onFilesChange,
}: AlbumBodyProps) {
  const t = useT();
  const places = useAlbumPlaces(albumId);
  const sections = places.data?.sections;
  const noLocation = places.data?.noLocation ?? EMPTY;
  const unnamed = t('album.label.unnamedPlace');
  const stops = useMemo(() => routeStops(sections ?? [], unnamed), [sections, unnamed]);
  // Numbers only make sense next to the map: every place must be on it.
  const numbered = stops.length > 0 && stops.length === (sections?.length ?? 0);

  // What the viewer and the right-click menu walk: the places in route order, then no-location.
  const files = useMemo(() => [...(sections ?? []).flatMap((s) => s.items), ...noLocation], [sections, noLocation]);
  useEffect(() => { onFilesChange?.(files); }, [files, onFilesChange]);

  if (places.isLoading) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <Skeleton className="h-[270px] w-full rounded-xl" />
        <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-1 sm:grid-cols-[repeat(auto-fill,minmax(168px,1fr))]">
          {Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="aspect-square rounded-md" />)}
        </div>
      </div>
    );
  }
  if (places.error || !places.data) {
    return (
      <div className="flex flex-col items-center py-20 text-center">
        <AlertCircle className="mb-4 size-12 text-destructive/40" />
        <p className="mb-3 text-sm font-medium">{t('common.error.somethingWentWrong')}</p>
        <Button variant="outline" size="sm" onClick={() => void places.refetch()}>{t('common.action.tryAgain')}</Button>
      </div>
    );
  }
  if (files.length === 0) return <EmptyState icon={Images} title={KIND_COPY.photos.emptyTitle} />;

  const groups: { key: string; group: MonthGroup }[] = (sections ?? []).map((s, i) => ({ key: s.key, group: placeGroup(s, i, unnamed, numbered) }));
  if (noLocation.length > 0) {
    groups.push({ key: NO_LOCATION_KEY, group: { key: NO_LOCATION_KEY, label: t('album.label.noLocation'), files: noLocation, count: noLocation.length } });
  }

  return (
    <div className="flex flex-col gap-8" data-testid="trip-body">
      {numbered && <TripRouteMap stops={stops} />}
      <div className="flex flex-col gap-12">
        {groups.map(({ key, group }) => (
          <div key={key} data-trip-section={key}>
            <Timeline
              months={[group]}
              kind="media"
              selected={selected}
              favourites={favourites}
              activeId={activeId}
              selectable={selectable}
              onOpen={onOpen}
              onToggleSelect={onToggleSelect}
              onSelectMany={onSelectMany}
              onFavourite={onFavourite}
              onContextMenu={onContextMenu}
            />
          </div>
        ))}
      </div>
      {places.data.truncated && (
        <p data-testid="trip-truncated" className="text-center text-xs text-muted-foreground tabular-nums">
          {t('album.label.showingYourNewestPhotosWithAPlace', { count: formatNumber(PLACES_MAX_ITEMS) })}
        </p>
      )}
    </div>
  );
}
