// A Vault album drawn as a Story: a cover hero (the album's cover, else its
// first photo) with the title and "dates · N photos", then a 760px column,
// one section per UTC day (dayKey, the key captions are filed under): the
// date, the day's caption, one large photo and the rest two per row. Members
// who can write edit the caption in place, as in story-body.tsx.
import { useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { BookOpen } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { formatDateWith } from '@/lib/format-locale';
import { plural } from '@/lib/library-request';
import { CAPTION_MAX, type PhotoIndexEntry, type VaultAlbum } from '@/lib/vault-album/format.generated';
import { VaultPhotoTile, VaultThumb } from './vault-thumb';
import { photoLabelDate } from './vault-photos';
import { groupByDay, type VaultBodyProps } from './vault-gallery-body';

/** Story order: oldest first, a story reads forward. */
export function storyOrder(entries: readonly PhotoIndexEntry[]): PhotoIndexEntry[] {
  return [...entries].sort((a, b) => a.taken_at - b.taken_at || (a.fileId < b.fileId ? -1 : 1));
}

export function VaultDayCaption({
  caption, canEdit, onSave,
}: { caption: string | undefined; canEdit: boolean; onSave: (text: string) => void }) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  // One save per edit: Enter saves, and the blur that follows must not save again.
  const settled = useRef(true);

  const open = () => { settled.current = false; setDraft(caption ?? ''); setEditing(true); };
  const finish = (save: boolean) => {
    if (settled.current) return;
    settled.current = true;
    setEditing(false);
    const next = draft.trim();
    if (!save || next === (caption ?? '')) return;
    onSave(next);
  };
  const onKey = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      // An IME is still composing: this Enter confirms a candidate, not the caption.
      if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
      e.preventDefault();
      finish(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish(false);
    }
  };

  if (editing) {
    return (
      <textarea
        data-story-caption-input
        aria-label={t('vault.album.addCaption')}
        autoFocus
        rows={2}
        value={draft}
        maxLength={CAPTION_MAX}
        dir="auto"
        // Over 280 characters (a paste, say) is refused, not cut.
        onChange={(e) => { if (e.target.value.length <= CAPTION_MAX) setDraft(e.target.value); }}
        onKeyDown={onKey}
        onBlur={() => finish(true)}
        className="w-full resize-none rounded-lg border border-input bg-background px-3 py-2 text-[22px] leading-snug font-medium tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
    );
  }
  if (!canEdit) {
    return caption ? <p dir="auto" className="text-[22px] leading-snug font-medium tracking-tight whitespace-pre-line">{caption}</p> : null;
  }
  return (
    <button
      type="button"
      data-story-caption-button
      onClick={open}
      dir="auto"
      className={`rounded-lg text-start text-[22px] leading-snug font-medium tracking-tight whitespace-pre-line hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring ${caption ? '' : 'text-muted-foreground/70'}`}
    >
      {caption || t('vault.album.addCaption')}
    </button>
  );
}

export function VaultStoryBody({
  album, entries, selected, canWrite, onOpen, onToggle, onCaption,
}: VaultBodyProps & { album: VaultAlbum; onCaption: (day: string, text: string) => void }) {
  const t = useT();
  const ordered = storyOrder(entries);
  const days = groupByDay(ordered);
  const anySelected = selected.size > 0;
  if (ordered.length === 0) return null;

  const cover = (album.cover && entries.find((e) => e.fileId === album.cover)) || ordered[0];
  const monthYear = (s: number) => formatDateWith(s, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const from = monthYear(ordered[0].taken_at);
  const to = monthYear(ordered[ordered.length - 1].taken_at);
  const range = from === to ? from : `${from} – ${to}`;

  const tile = (e: PhotoIndexEntry) => (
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
  );

  return (
    <div className="flex flex-col gap-8" data-testid="vault-story-body">
      <div data-story-hero className="relative h-[380px] overflow-hidden rounded-3xl bg-muted">
        <div className="absolute inset-0"><VaultThumb thumb={cover.thumb} /></div>
        <div className="absolute inset-0 bg-gradient-to-b from-transparent from-45% to-black/70" />
        <div className="absolute inset-x-6 bottom-6 flex flex-col gap-2 text-white sm:inset-x-9 sm:bottom-8">
          <span className="inline-flex h-6 items-center gap-1.5 self-start rounded-full border border-white/15 bg-neutral-900/70 ps-2 pe-2.5 text-xs font-semibold">
            <BookOpen className="size-3.5" aria-hidden="true" />{t('album.label.kindStory')}
          </span>
          <h2 dir="auto" className="text-3xl leading-[1.02] font-bold tracking-tight sm:text-5xl">{album.title}</h2>
          <p className="text-[15px] text-white/85">{range} · {plural('photos', ordered.length)}</p>
        </div>
      </div>

      <div className="mx-auto flex w-full max-w-[760px] flex-col gap-8">
        {days.map((d) => {
          const [large, ...rest] = d.entries;
          return (
            <section key={d.key} data-story-day={d.key} className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <h3 className="text-[13px] font-semibold tracking-wide text-muted-foreground">
                  {formatDateWith(d.takenAt, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}
                </h3>
                <VaultDayCaption caption={album.captions[d.key]} canEdit={canWrite} onSave={(text) => onCaption(d.key, text)} />
              </div>
              <div data-story-large className="[&>div]:aspect-[3/2] [&>div]:rounded-2xl">{tile(large)}</div>
              {rest.length > 0 && <div data-story-rest className="grid grid-cols-2 gap-2 [&>div]:rounded-xl">{rest.map(tile)}</div>}
            </section>
          );
        })}
      </div>
    </div>
  );
}
