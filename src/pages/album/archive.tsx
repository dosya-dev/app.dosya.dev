// Album > Archive: the photos (and videos) this member archived. Archiving
// is per member - it hides a photo from their own Photos timeline and
// nobody else's - so the page says so, and Unarchive puts them back.
import { useState } from 'react';
import { Archive } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { AlbumFeed } from '@/components/album/feed';
import { Chips } from '@/components/album/chips';
import type { TimelineKind } from '@/components/album/timeline';
import { useT } from '@/lib/i18n';
import type { MessageKey } from '@/i18n/keys';
import { plural } from '@/lib/library-request';

const ARCHIVE_CHIPS: { id: TimelineKind; labelKey: MessageKey }[] = [
  { id: 'photos', labelKey: 'common.heading.photos' },
  { id: 'videos', labelKey: 'files.heading.videos' },
];

export default function AlbumArchivePage() {
  const t = useT();
  const [kind, setKind] = useState<TimelineKind>('photos');
  const [total, setTotal] = useState<number | null>(null);
  const explainer = t('album.description.archivedPhotosAreHiddenFromYourPhotosTimelineOnly');

  return (
    <div className="flex flex-col gap-7 px-4 pt-6 pb-14 sm:px-6 lg:px-10">
      <header className="flex flex-col gap-1">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t('album.label.archive')}</h1>
        <p className="max-w-prose text-sm text-muted-foreground" data-testid="archive-explainer">{explainer}</p>
        <p className="min-h-5 text-xs text-muted-foreground tabular-nums">{total !== null && total > 0 ? plural(kind, total) : ''}</p>
      </header>

      <Chips chips={ARCHIVE_CHIPS} value={kind} onChange={(k) => { setKind(k); setTotal(null); }} label={t('album.label.archive')} />

      <AlbumFeed
        kind={kind}
        archived="only"
        mode="unarchive"
        onTotal={setTotal}
        empty={<EmptyState icon={Archive} cards="photos" title={t('album.empty.nothingArchivedYet')} description={t('album.description.archivedPhotosAreHiddenFromYourPhotosTimelineOnly')} />}
      />
    </div>
  );
}
