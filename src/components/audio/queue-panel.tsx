import { Play } from 'lucide-react';
import { stripExt } from '@dosya-dev/audio-player';
import { humanSize } from '@/lib/helpers';
import type { FileItem } from '@/lib/file-types';
import { ListCover } from '@/components/music/list-cover';

interface Props {
  queue: FileItem[];
  activeIndex: number;
  playing: boolean;
  /** Folder path for the row subtitle. Empty when the caller has no folder context. */
  folder: string;
  onPick: (index: number) => void;
  /**
   * Row text for callers whose queue is songs rather than files (the Music
   * player): title, a per-row subtitle and the right-hand figure. Without it a
   * row shows the file name, the folder and the size.
   */
  describe?: (item: FileItem, index: number) => { title: string; subtitle?: string | null; meta?: string | null };
  /**
   * Show each row's song cover beside the number (the Music player, whose
   * queue is library songs). A folder's files keep the plain number.
   */
  covers?: boolean;
}

/** The rows only - the player owns the tab header above them. */
export function QueuePanel({ queue, activeIndex, playing, folder, onPick, describe, covers = false }: Props) {
  return (
    <>
      {queue.map((t, i) => {
          const active = i === activeIndex;
          const own = describe?.(t, i);
          const subtitle = own ? own.subtitle : folder;
          return (
            <button
              key={`${t.id}-${i}`}
              data-track
              onClick={() => onPick(i)}
              aria-current={active ? 'true' : undefined}
              className={`group grid w-full ${covers ? 'grid-cols-[26px_40px_1fr_auto]' : 'grid-cols-[26px_1fr_auto]'} items-center gap-3.5 border-b border-border/55 px-5 py-2 text-start transition-colors ${
                active ? 'bg-primary/10' : 'hover:bg-foreground/5'
              }`}
            >
              <span className="flex h-4 items-center justify-center font-mono text-xs tabular-nums text-muted-foreground">
                {active ? (
                  // State, not decoration: the bars run while it plays and
                  // hold still when it is paused.
                  <span className="flex h-[13px] items-end gap-[2px]" aria-hidden>
                    <i className={`w-[2.5px] rounded-sm bg-primary h-[46%] ${playing ? 'animate-pulse' : ''}`} />
                    <i className={`w-[2.5px] rounded-sm bg-primary h-full ${playing ? 'animate-pulse' : ''}`} />
                    <i className={`w-[2.5px] rounded-sm bg-primary h-[68%] ${playing ? 'animate-pulse' : ''}`} />
                  </span>
                ) : (
                  <>
                    <span className="group-hover:hidden">{String(i + 1).padStart(2, '0')}</span>
                    <Play className="hidden size-3 fill-current text-foreground group-hover:block" />
                  </>
                )}
              </span>

              {covers && <ListCover fileIds={[t.id]} size="row" kind="album" />}

              <span className="min-w-0">
                <span className={`block truncate text-sm leading-snug ${active ? 'font-bold' : 'font-medium'}`}>
                  {own ? own.title : stripExt(t.name)}
                </span>
                {subtitle && (
                  <span data-subtitle className="block truncate text-xs text-muted-foreground">
                    {subtitle}
                  </span>
                )}
              </span>

              {/* Size, not duration: a duration would mean downloading and
                  decoding every file in the folder just to fill a column. */}
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {own ? own.meta : humanSize(t.size_bytes)}
              </span>
            </button>
          );
      })}
    </>
  );
}
