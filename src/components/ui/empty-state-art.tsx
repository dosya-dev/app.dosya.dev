import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

/** What the two tilted cards behind the tile hint at. */
export type EmptyStateCards = 'photos' | 'files' | 'rows';
/** `full` for a page or tab, `compact` for dropdowns, dialogs and side panels. */
export type EmptyStateArtSize = 'full' | 'compact';

export interface EmptyStateArtProps {
  icon: LucideIcon;
  cards?: EmptyStateCards;
  /** Adds the red "!" badge. Only for a failed load, never for an empty one. */
  error?: boolean;
  size?: EmptyStateArtSize;
  className?: string;
}

const PHOTO_TONES = [
  'bg-gradient-to-br from-amber-200 to-rose-300',
  'bg-gradient-to-br from-sky-200 to-indigo-300',
] as const;

function Card(props: { cards: EmptyStateCards; tone: string; big: boolean; className: string }) {
  const { cards, tone, big } = props;
  return (
    <div
      className={cn(
        'absolute flex flex-col rounded-xl border bg-card shadow-sm',
        big ? 'w-[72px] gap-1.5 p-1.5' : 'w-14 gap-1 p-1.5',
        props.className,
      )}
    >
      {cards === 'photos' ? (
        <div className={cn('rounded-md', tone, big ? 'h-9' : 'h-7')} />
      ) : cards === 'rows' ? (
        <div className="flex items-center gap-1">
          <span className={cn('shrink-0 rounded-full bg-muted', big ? 'size-3.5' : 'size-3')} />
          <span className="h-1 flex-1 rounded-full bg-border" />
        </div>
      ) : (
        <div className={cn('rounded-md bg-muted', big ? 'size-5' : 'size-4')} />
      )}
      <div className="h-1 w-full rounded-full bg-border" />
      <div className="h-1 w-3/5 rounded-full bg-border" />
    </div>
  );
}

/**
 * The small picture above every page-size empty and error state: the screen's
 * icon on a rounded tile, with two little tilted cards peeking out behind it.
 * Sized to sit above a heading, not to fill the page - the words carry the
 * meaning, the picture only says "this is where X will be".
 *
 * Decoration only, hidden from screen readers.
 */
export function EmptyStateArt({ icon: Icon, cards = 'files', error = false, size = 'full', className }: EmptyStateArtProps) {
  const big = size === 'full';
  return (
    <div
      aria-hidden="true"
      data-testid="empty-state-art"
      data-size={size}
      data-cards={cards}
      className={cn('relative shrink-0', big ? 'h-[92px] w-[168px]' : 'h-[72px] w-[132px]', className)}
    >
      <Card cards={cards} tone={PHOTO_TONES[0]} big={big} className={cn('-rotate-[10deg]', big ? 'start-1 top-4' : 'start-1 top-3')} />
      <Card cards={cards} tone={PHOTO_TONES[1]} big={big} className={cn('rotate-[9deg]', big ? 'end-1 top-2' : 'end-1 top-1.5')} />
      <div className="absolute inset-x-0 bottom-0 flex justify-center">
        <div
          className={cn(
            'relative grid place-items-center bg-primary text-primary-foreground shadow-[0_8px_20px_rgba(0,0,0,0.16)]',
            big ? 'size-16 rounded-[20px]' : 'size-12 rounded-[15px]',
          )}
        >
          <Icon size={big ? 26 : 20} strokeWidth={1.75} />
          {error && <ErrorBadge size={big ? 'md' : 'sm'} />}
        </div>
      </div>
    </div>
  );
}

/** The red "!" on a tile. Ringed in the page colour so it reads on any surface. */
export function ErrorBadge(props: { size: 'sm' | 'md' | 'lg' }) {
  return (
    <span
      data-testid="empty-state-error-badge"
      className={cn(
        'absolute grid place-items-center rounded-full bg-destructive font-bold leading-none text-destructive-foreground ring-background',
        props.size === 'lg' && '-end-2 -top-2 size-7 text-sm ring-[3px]',
        props.size === 'md' && '-end-1.5 -top-1.5 size-[22px] text-xs ring-[3px]',
        props.size === 'sm' && '-end-1 -top-1 size-4 text-[10px] ring-2',
      )}
    >
      !
    </span>
  );
}

/**
 * The small icon of an inline row: quiet (muted), so a section with nothing in
 * it never shouts louder than the sections that have content. A failed load
 * tints it red instead of adding a badge.
 */
export function EmptyStateTile({ icon: Icon, error = false, className }: { icon: LucideIcon; error?: boolean; className?: string }) {
  return (
    <div
      aria-hidden="true"
      data-testid="empty-state-tile"
      data-error={error ? '' : undefined}
      className={cn(
        'grid size-8 shrink-0 place-items-center rounded-lg',
        error ? 'bg-destructive/10 text-destructive' : 'bg-muted text-muted-foreground',
        className,
      )}
    >
      <Icon size={16} strokeWidth={1.75} />
    </div>
  );
}
