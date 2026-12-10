// Album > Photos: the member's timeline (their archived photos left out),
// with the filter chips and the day-grouped grid with its year rail (components/album/feed.tsx).
// With Album search on for the workspace, the search field sits above them
// (components/album/photo-search.tsx) and its results replace them while a search is shown.
// With Memories on, the Memories strip sits above both (only when there is a card)
// and a gear in the header opens the Memories settings (always, so a person who
// turned Memories off can turn them back on).
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Images, Settings2 } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { AlbumFeed } from '@/components/album/feed';
import { Chips } from '@/components/album/chips';
import { PhotoSearch } from '@/components/album/photo-search';
import { MemoriesStrip } from '@/components/album/memories/memories-strip';
import { useAlbumMemoriesEnabled, useAlbumSearchEnabled } from '@/hooks/use-album-enabled';
import { useWorkspace } from '@/stores/workspace';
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
  const searchOn = useAlbumSearchEnabled();
  const memoriesOn = useAlbumMemoriesEnabled();
  const wsId = useWorkspace((s) => s.activeId);

  const feed = (
    <>
      <Chips chips={PHOTO_CHIPS} value={chip} onChange={(c) => { setChip(c); setTotal(null); }} label={t('common.heading.photos')} />

      <AlbumFeed
        key={chip}
        kind={view.kind}
        archived="exclude"
        filter={view.filter}
        mode="archive"
        onTotal={setTotal}
        empty={<EmptyState icon={Images} cards="photos" title={copy.emptyTitle} description={chip === 'all' || chip === 'videos' ? copy.emptyDescription : undefined} />}
      />
    </>
  );

  return (
    <div className="flex flex-col gap-7 px-4 pt-6 pb-14 sm:px-6 lg:px-10">
      <header className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t('common.heading.photos')}</h1>
          <p className="min-h-5 text-sm text-muted-foreground tabular-nums">{total !== null ? plural(view.kind, total) : ''}</p>
        </div>
        {memoriesOn && (
          <Link
            to="/album/photos/memories"
            aria-label={t('album.memories.settings')}
            title={t('album.memories.settings')}
            data-testid="memories-settings-link"
            className="mt-1 inline-flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <Settings2 className="size-5" />
          </Link>
        )}
      </header>

      {memoriesOn && wsId && <MemoriesStrip key={wsId} wsId={wsId} />}

      {searchOn && wsId ? <PhotoSearch key={wsId} wsId={wsId}>{feed}</PhotoSearch> : feed}
    </div>
  );
}
