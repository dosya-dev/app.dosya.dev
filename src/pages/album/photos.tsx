// Album > Photos: the member's timeline (their archived photos left out),
// with the filter chips and the day-grouped grid with its year rail (components/album/feed.tsx).
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Images } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { AlbumFeed } from '@/components/album/feed';
import { Chips } from '@/components/album/chips';
import type { TimelineKind } from '@/components/album/timeline';
import { useT } from '@/lib/i18n';
import type { MessageKey } from '@/i18n/keys';
import { KIND_COPY, copyKind, plural, type LibraryFilter } from '@/lib/library-request';

export type PhotoChip = 'all' | 'favourites' | 'videos' | 'live' | 'screenshots';

export const PHOTO_CHIPS: { id: PhotoChip; labelKey: MessageKey }[] = [
  { id: 'all', labelKey: 'common.label.all' },
  { id: 'favourites', labelKey: 'common.label.favourites' },
  { id: 'videos', labelKey: 'files.heading.videos' },
  { id: 'live', labelKey: 'album.label.live' },
  { id: 'screenshots', labelKey: 'album.label.screenshots' },
];

/**
 * The library request a chip makes: All is photos and videos mixed, Videos the
 * videos kind, Favourites photos and videos mixed (a favourite video is still
 * a favourite), Live and Screenshots photos with a filter.
 */
export function chipView(chip: PhotoChip): { kind: TimelineKind; filter?: LibraryFilter } {
  if (chip === 'videos') return { kind: 'videos' };
  if (chip === 'all') return { kind: 'media' };
  if (chip === 'favourites') return { kind: 'media', filter: 'favourites' };
  return { kind: 'photos', filter: chip };
}

/** `?filter=` (from the Albums page's "Made for you" tiles) picks the starting chip. */
export function chipFromParam(v: string | null): PhotoChip {
  return PHOTO_CHIPS.some((c) => c.id === v) ? (v as PhotoChip) : 'all';
}

export default function AlbumPhotosPage() {
  const t = useT();
  const [params] = useSearchParams();
  const [chip, setChip] = useState<PhotoChip>(() => chipFromParam(params.get('filter')));
  const [total, setTotal] = useState<number | null>(null);
  const view = chipView(chip);
  const copy = KIND_COPY[copyKind(view.kind)];

  return (
    <div className="flex flex-col gap-7 px-4 pt-6 pb-14 sm:px-6 lg:px-10">
      <header className="flex flex-col gap-1">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t('common.heading.photos')}</h1>
        <p className="min-h-5 text-sm text-muted-foreground tabular-nums">{total !== null ? plural(view.kind, total) : ''}</p>
      </header>

      <Chips chips={PHOTO_CHIPS} value={chip} onChange={(c) => { setChip(c); setTotal(null); }} label={t('common.heading.photos')} />

      <AlbumFeed
        key={chip}
        kind={view.kind}
        archived="exclude"
        filter={view.filter}
        mode="archive"
        onTotal={setTotal}
        empty={<EmptyState icon={Images} title={copy.emptyTitle} description={chip === 'all' || chip === 'videos' ? copy.emptyDescription : undefined} />}
      />
    </div>
  );
}
