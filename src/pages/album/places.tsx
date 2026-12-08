// Album > Places: one card per trip, newest first. A trip is a stretch of
// geotagged photos and videos (real EXIF GPS only) with no gap of more than
// two days, at most a month long; it can cover several places. When the
// member has more than 20,000 such items the server groups only the newest
// (`truncated`) and a line under the grid says so. The server builds the trips and
// names the places (GeoNames towns, looked up on our servers); this page
// only draws them. Each card opens the trip (place-trip.tsx). Its corner
// holds a small route map of the trip's stops (components/album/trip-mini-map).
//
// Dates: the server sends each trip and section's first and last day as
// YYYY-MM-DD already in the viewer's zone (from_day/to_day); they are read as
// calendar dates, never shifted by a time zone.
import { Link } from 'react-router-dom';
import { AlertCircle, MapPin, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { FilePreviewImage } from '@/components/file-preview-image';
import { TripMiniMap } from '@/components/album/trip-mini-map';
import { usePlaceTrips } from '@/hooks/use-albums';
import { PLACES_MAX_ITEMS, UNNAMED_PLACE_KEY, type PlaceTrip } from '@/lib/album-api';
import { formatDateRangeWith, formatNumber } from '@/lib/format-locale';
import { plural } from '@/lib/library-request';
import { currentLocale, useT } from '@/lib/i18n';
import { intlTag, type Locale } from '@/i18n/locales';

const COUNTRY_KEY = /^[A-Z]{2}$/;

/**
 * A country-only place (no town within reach) has the bare ISO country code
 * as its key; its name is the country in the app language, falling back to the
 * server's English name.
 */
export function countryName(code: string, fallback: string, locale: Locale): string {
  try {
    return new Intl.DisplayNames([intlTag(locale) ?? 'en'], { type: 'region' }).of(code) || fallback;
  } catch {
    return fallback;
  }
}

/** A place's name; the server's "Unnamed place" (key `unknown`) in the app language, a country-only place as its country in the app language. */
export function placeName(place: { key: string; name: string }, unnamed: string, locale: Locale = currentLocale()): string {
  if (place.key === UNNAMED_PLACE_KEY) return unnamed;
  return COUNTRY_KEY.test(place.key) ? countryName(place.key, place.name, locale) : place.name;
}

/**
 * "Kaş · Kalkan · Fethiye +2". The title lists names only, so the unnamed
 * place is recognised by the name the trip's `places` give key `unknown`.
 */
export function tripTitle(trip: Pick<PlaceTrip, 'title_places' | 'extra_places' | 'places'>, unnamed: string, locale: Locale = currentLocale()): string {
  const serverUnnamed = trip.places.find((p) => p.key === UNNAMED_PLACE_KEY)?.name;
  const names = trip.title_places
    .map((n) => {
      if (serverUnnamed !== undefined && n === serverUnnamed) return unnamed;
      const country = trip.places.find((p) => p.name === n && COUNTRY_KEY.test(p.key));
      return country ? placeName(country, unnamed, locale) : n;
    })
    .join(' · ');
  return trip.extra_places > 0 ? `${names} +${formatNumber(trip.extra_places)}` : names;
}

// English follows en-US ("Jul 12 – 20, 2025"); other languages their own order.
const RANGE_EN_TAG = 'en-US';

/** A YYYY-MM-DD calendar day as the UTC midnight of that date, so formatting it in UTC never shifts the day. */
function calendarDay(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/** "Jul 12 – 20, 2025", or "Dec 28, 2025 – Jan 3, 2026" across a new year, in the app language. */
export function tripRange(fromDay: string, toDay: string): string {
  return formatDateRangeWith(calendarDay(fromDay), calendarDay(toDay), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }, RANGE_EN_TAG);
}

/** "Jul 12 – 15": a section inside a trip, whose header already carries the year. */
export function sectionRange(fromDay: string, toDay: string): string {
  return formatDateRangeWith(calendarDay(fromDay), calendarDay(toDay), { day: 'numeric', month: 'short', timeZone: 'UTC' }, RANGE_EN_TAG);
}

function CoverImage({ fileId }: { fileId: string }) {
  return (
    <FilePreviewImage
      fileId={fileId}
      fileName="cover.jpg"
      size={512}
      className="size-full object-cover transition-[filter] group-hover:brightness-105"
      fallback={<div className="size-full bg-muted" />}
    />
  );
}

/** One photo fills the card; two sit side by side; three put the first tall on the start side; four make a 2×2. */
function Collage({ ids }: { ids: string[] }) {
  const covers = ids.slice(0, 4);
  if (covers.length === 0) {
    return <div className="flex size-full items-center justify-center"><MapPin className="size-8 text-muted-foreground" /></div>;
  }
  if (covers.length === 1) return <CoverImage fileId={covers[0]} />;
  const grid = covers.length === 2 ? 'grid-cols-2 grid-rows-1' : 'grid-cols-2 grid-rows-2';
  return (
    <div className={`grid size-full gap-0.5 ${grid}`}>
      {covers.map((id, i) => (
        <div key={id} className={`min-h-0 overflow-hidden ${covers.length === 3 && i === 0 ? 'row-span-2' : ''}`}>
          <CoverImage fileId={id} />
        </div>
      ))}
    </div>
  );
}

function TripCard({ trip }: { trip: PlaceTrip }) {
  const t = useT();
  return (
    <Link
      to={`/album/places/${encodeURIComponent(trip.id)}`}
      data-trip={trip.id}
      className="group flex flex-col gap-2.5 rounded-2xl focus-visible:outline-3 focus-visible:outline-offset-4 focus-visible:outline-green-500"
    >
      <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-muted">
        <Collage ids={trip.cover_file_ids} />
        {/* `stops` is absent from a response an older API sent. */}
        <TripMiniMap stops={trip.stops ?? []} className="absolute bottom-2.5 end-2.5 aspect-[4/3] w-[36%]" />
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <span className="truncate text-[15px] font-semibold" dir="auto">{tripTitle(trip, t('album.label.unnamedPlace'))}</span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground tabular-nums">
          <span>{tripRange(trip.from_day, trip.to_day)}</span>
          <span>· {plural('media', trip.count)}</span>
        </span>
      </div>
    </Link>
  );
}

export default function PlacesPage() {
  const t = useT();
  const trips = usePlaceTrips();
  const list = trips.data?.trips ?? [];

  let body;
  if (trips.isLoading) {
    body = (
      <div className="grid grid-cols-2 gap-5 md:grid-cols-3 xl:grid-cols-4" aria-busy="true">
        {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="aspect-[4/3] rounded-2xl" />)}
      </div>
    );
  } else if (trips.error) {
    body = (
      <div className="flex flex-col items-center justify-center py-20 text-center">
        <AlertCircle className="mb-4 size-12 text-destructive/40" />
        <p className="mb-3 text-sm font-medium">{t('common.error.somethingWentWrong')}</p>
        <Button variant="outline" size="sm" onClick={() => void trips.refetch()}><RefreshCw className="size-3" /> {t('common.action.tryAgain')}</Button>
      </div>
    );
  } else if (list.length === 0) {
    body = <EmptyState icon={MapPin} title={t('album.empty.noTripsYet')} description={t('album.empty.photosWithALocationShowUpHere')} />;
  } else {
    body = (
      <div className="grid grid-cols-2 gap-x-5 gap-y-7 md:grid-cols-3 xl:grid-cols-4" data-testid="trip-grid">
        {list.map((trip) => <TripCard key={trip.id} trip={trip} />)}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8 px-4 pt-6 pb-10 sm:px-6 lg:px-10">
      <header className="flex flex-col gap-1">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t('album.label.places')}</h1>
        <p className="min-h-5 text-sm text-muted-foreground tabular-nums">{trips.data ? t('album.label.countTrips', { count: list.length }) : ''}</p>
      </header>
      {body}
      {trips.data?.truncated && list.length > 0 && (
        <p data-testid="places-truncated" className="text-center text-xs text-muted-foreground tabular-nums">
          {t('album.label.showingYourNewestPhotosWithAPlace', { count: formatNumber(PLACES_MAX_ITEMS) })}
        </p>
      )}
    </div>
  );
}
