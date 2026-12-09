/**
 * Photos inside a Vault Space (B3): every indexed photo as month sections,
 * newest first, with trip cards worked out on this device above the grid and
 * the backfill's progress while it runs. Tiles open the original in a simple
 * viewer.
 */
import { useMemo, useState } from 'react';
import { AlertCircle, Images, MapPin, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { useT } from '@/lib/i18n';
import { formatDateWith } from '@/lib/format-locale';
import { plural } from '@/lib/library-request';
import { monthKey, type PhotoIndexEntry } from '@/lib/vault-album/format.generated';
import type { DeviceTrip } from '@/lib/places-core.generated';
import { useVaultBackfillProgress, useVaultIndex, useVaultTrips } from '@/lib/vault-album/use-vault-album';
import { VaultPhotoTile, VaultThumb } from './vault-thumb';
import { VaultLightbox } from './vault-lightbox';

export interface MonthGroup { key: string; takenAt: number; entries: PhotoIndexEntry[] }

/** Newest first, then grouped by UTC month. */
export function groupByMonth(entries: readonly PhotoIndexEntry[]): MonthGroup[] {
  const sorted = [...entries].sort((a, b) => b.taken_at - a.taken_at || (a.fileId < b.fileId ? -1 : 1));
  const out: MonthGroup[] = [];
  for (const e of sorted) {
    const key = monthKey(e.taken_at);
    const last = out[out.length - 1];
    if (last && last.key === key) last.entries.push(e);
    else out.push({ key, takenAt: e.taken_at, entries: [e] });
  }
  return out;
}

export const photoLabelDate = (takenAt: number) => formatDateWith(takenAt, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

function tripTitle(trip: DeviceTrip, unnamed: string): string {
  return trip.title_places.length > 0 ? trip.title_places.join(' · ') : unnamed;
}

function tripRange(trip: DeviceTrip): string {
  const day = (s: number) => formatDateWith(s, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return trip.from_day === trip.to_day ? day(trip.from) : `${day(trip.from)} – ${day(trip.to)}`;
}

export function PreparingBar() {
  const t = useT();
  const { running, done, total } = useVaultBackfillProgress();
  if (!running || total === 0) return null;
  return (
    <div data-vault-preparing className="flex flex-col gap-1.5 rounded-lg border bg-muted/40 px-3 py-2" role="status">
      <span className="text-xs text-muted-foreground">{t('vault.album.preparing', { done, total })}</span>
      <div className="h-1 overflow-hidden rounded-full bg-muted">
        <div className="h-full bg-primary transition-[width]" style={{ width: `${Math.round((done / total) * 100)}%` }} />
      </div>
    </div>
  );
}

export function VaultPhotos() {
  const t = useT();
  const index = useVaultIndex();
  const trips = useVaultTrips();
  const [trip, setTrip] = useState<DeviceTrip | null>(null);
  const [open, setOpen] = useState<number | null>(null);

  const byId = useMemo(() => new Map((index.data ?? []).map((e) => [e.fileId, e])), [index.data]);
  const shown = useMemo(() => {
    const all = index.data ?? [];
    if (!trip) return all;
    const ids = new Set(trip.items);
    return all.filter((e) => ids.has(e.fileId));
  }, [index.data, trip]);
  const months = useMemo(() => groupByMonth(shown), [shown]);
  const ordered = useMemo(() => months.flatMap((m) => m.entries), [months]);
  const position = useMemo(() => new Map(ordered.map((e, i) => [e.fileId, i])), [ordered]);

  let body: React.ReactNode;
  if (index.isError) {
    body = (
      <div className="flex flex-col items-center py-16 text-center">
        <AlertCircle className="mb-3 size-10 text-destructive/40" />
        <p className="mb-3 text-sm text-muted-foreground">{t('vault.album.loadError')}</p>
        <Button variant="outline" size="sm" onClick={() => void index.refetch()}>{t('common.action.tryAgain')}</Button>
      </div>
    );
  } else if (index.isLoading) {
    body = (
      <div className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-1" aria-busy="true">
        {Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="aspect-square rounded-md" />)}
      </div>
    );
  } else if ((index.data ?? []).length === 0) {
    body = <EmptyState icon={Images} title={t('vault.album.noPhotos')} description={t('vault.album.noPhotosHint')} />;
  } else {
    body = (
      <div className="flex flex-col gap-6">
        {months.map((m) => (
          <section key={m.key} data-vault-month={m.key} className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">{formatDateWith(m.takenAt, { month: 'long', year: 'numeric', timeZone: 'UTC' })}</h3>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-1">
              {m.entries.map((e) => (
                <VaultPhotoTile
                  key={e.fileId}
                  entry={e}
                  label={t('vault.album.openPhoto', { name: photoLabelDate(e.taken_at) })}
                  onOpen={() => setOpen(position.get(e.fileId) ?? 0)}
                />
              ))}
            </div>
          </section>
        ))}
      </div>
    );
  }

  const tripList = trips.data ?? [];
  return (
    <div className="flex flex-col gap-4">
      <PreparingBar />
      {tripList.length > 0 && !index.isError && (
        <section className="flex flex-col gap-2" data-vault-trips>
          <h3 className="text-sm font-semibold">{t('vault.album.trips')}</h3>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {tripList.map((tr) => {
              const title = tripTitle(tr, t('vault.album.unnamedPlace'));
              const active = trip?.id === tr.id;
              return (
                <button
                  key={tr.id}
                  type="button"
                  data-vault-trip={tr.id}
                  aria-pressed={active}
                  aria-label={t('vault.album.tripPhotos', { place: title })}
                  onClick={() => setTrip(active ? null : tr)}
                  className={`flex w-56 shrink-0 items-center gap-2.5 rounded-xl border p-2 text-start transition-colors hover:bg-muted/60 ${active ? 'border-primary bg-primary/5' : ''}`}
                >
                  <div className="size-12 shrink-0 overflow-hidden rounded-lg"><VaultThumb thumb={byId.get(tr.cover)?.thumb ?? null} /></div>
                  <div className="flex min-w-0 flex-col">
                    <span dir="auto" className="flex items-center gap-1 truncate text-xs font-semibold"><MapPin className="size-3 shrink-0" aria-hidden="true" />{title}</span>
                    <span className="truncate text-[11px] text-muted-foreground">{tripRange(tr)}</span>
                    <span className="text-[11px] text-muted-foreground">{plural('photos', tr.count)}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}
      {trip && (
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" className="gap-1 rounded-full" onClick={() => setTrip(null)} data-vault-all-photos>
            <X className="size-3.5" /> {t('vault.album.allPhotos')}
          </Button>
          <span dir="auto" className="truncate text-sm text-muted-foreground">{t('vault.album.tripPhotos', { place: tripTitle(trip, t('vault.album.unnamedPlace')) })}</span>
        </div>
      )}
      {body}
      {open !== null && ordered[open] && (
        <VaultLightbox items={ordered} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />
      )}
    </div>
  );
}
