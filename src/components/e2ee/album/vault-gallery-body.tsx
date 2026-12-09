// A Vault album drawn as a Gallery: the album's photos newest first, one
// section per day, in the grid of components/album/layouts/gallery-body.tsx.
import { useT } from '@/lib/i18n';
import { formatDateWith } from '@/lib/format-locale';
import { dayKey, type PhotoIndexEntry } from '@/lib/vault-album/format.generated';
import { VaultPhotoTile } from './vault-thumb';
import { photoLabelDate } from './vault-photos';

export interface VaultBodyProps {
  /** The album's photos that are still in the Space (missing ids already skipped). */
  entries: PhotoIndexEntry[];
  selected: ReadonlySet<string>;
  canWrite: boolean;
  onOpen: (fileId: string) => void;
  onToggle: (fileId: string) => void;
}

export interface DayGroup { key: string; takenAt: number; entries: PhotoIndexEntry[] }

/** Days in the given order of `sorted` (a day appears once, where its first photo is). */
export function groupByDay(sorted: readonly PhotoIndexEntry[]): DayGroup[] {
  const byDay = new Map<string, DayGroup>();
  for (const e of sorted) {
    const key = dayKey(e.taken_at);
    const d = byDay.get(key);
    if (d) d.entries.push(e);
    else byDay.set(key, { key, takenAt: e.taken_at, entries: [e] });
  }
  return [...byDay.values()];
}

/** Gallery order: newest first. */
export function galleryOrder(entries: readonly PhotoIndexEntry[]): PhotoIndexEntry[] {
  return [...entries].sort((a, b) => b.taken_at - a.taken_at || (a.fileId < b.fileId ? -1 : 1));
}

export function VaultGalleryBody({ entries, selected, canWrite, onOpen, onToggle }: VaultBodyProps) {
  const t = useT();
  const days = groupByDay(galleryOrder(entries));
  const anySelected = selected.size > 0;
  return (
    <div className="flex flex-col gap-6" data-testid="vault-gallery-body">
      {days.map((d) => (
        <section key={d.key} data-vault-day={d.key} className="flex flex-col gap-2">
          <h3 className="text-[13px] font-semibold text-muted-foreground">
            {formatDateWith(d.takenAt, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}
          </h3>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-1 sm:grid-cols-[repeat(auto-fill,minmax(168px,1fr))]">
            {d.entries.map((e) => (
              <VaultPhotoTile
                key={e.fileId}
                entry={e}
                label={t('vault.album.openPhoto', { name: photoLabelDate(e.taken_at) })}
                selectLabel={t('common.accessibility.selectName', { name: photoLabelDate(e.taken_at) })}
                onOpen={() => onOpen(e.fileId)}
                selected={selected.has(e.fileId)}
                anySelected={anySelected}
                onToggle={canWrite ? () => onToggle(e.fileId) : undefined}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
