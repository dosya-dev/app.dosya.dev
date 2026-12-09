/**
 * The Memories strip at the top of Album > Photos: a horizontal row of
 * rounded cards (cover, title, date line). It shows only when there is at
 * least one card; while loading, after an error, with Memories turned off or
 * with nothing for today it renders nothing, so the Photos tab looks as it
 * did. A card opens the memory as a full-screen story.
 */
import { useState } from 'react';
import { Images } from 'lucide-react';
import { FilePreviewImage } from '@/components/file-preview-image';
import { useMemories } from '@/hooks/use-memories';
import type { MemoryCard } from '@/lib/album-api';
import { useLocale, useT } from '@/lib/i18n';
import { memoryKeyLabel, memoryTitle } from './memory-title';
import { MemoryStory } from './memory-story';

export function MemoriesStrip({ wsId }: { wsId: string }) {
  const t = useT();
  const { locale } = useLocale();
  const { data } = useMemories(wsId);
  const [open, setOpen] = useState<MemoryCard | null>(null);
  const cards = data && !data.memories_off ? data.cards : [];

  return (
    <>
      {cards.length > 0 && (
        <section aria-labelledby="album-memories-heading" data-testid="memories-strip" className="flex flex-col gap-3">
          <h2 id="album-memories-heading" className="text-lg font-semibold">{t('album.memories.title')}</h2>
          <ul className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
            {cards.map((c) => {
              const title = memoryTitle(c, t, locale);
              return (
                <li key={c.key} className="shrink-0 snap-start">
                  <button
                    type="button"
                    data-memory-key={c.key}
                    aria-label={t('album.memories.open', { title })}
                    onClick={() => setOpen(c)}
                    className="group relative block h-56 w-40 overflow-hidden rounded-2xl bg-muted text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:h-64 sm:w-48"
                  >
                    <FilePreviewImage
                      fileId={c.cover_file_id}
                      fileName=""
                      size={512}
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
                      fallback={<div className="flex h-full w-full items-center justify-center"><Images className="size-8 text-muted-foreground/50" /></div>}
                    />
                    <span className="absolute inset-x-0 bottom-0 flex flex-col gap-0.5 bg-gradient-to-t from-black/75 via-black/40 to-transparent px-3 pt-10 pb-3 text-white">
                      <span className="line-clamp-2 text-sm font-semibold leading-snug" dir="auto">{title}</span>
                      <span className="text-xs text-white/80">{memoryKeyLabel(c.key, locale)}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {open && <MemoryStory wsId={wsId} card={open} onClose={() => setOpen(null)} />}
    </>
  );
}
