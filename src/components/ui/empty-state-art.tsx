import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

// Same parts as the Vault, Album and Music intros: the panel sits on the card
// colour, the tilted chips on the page colour, the tile on the primary colour.
const PANEL = 'border bg-card';
const CHIP = 'border bg-background';
const LINE = 'rounded-full bg-border';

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
  'bg-gradient-to-br from-amber-300 to-rose-400',
  'bg-gradient-to-br from-sky-300 to-indigo-400',
] as const;

function CardBody(props: { cards: EmptyStateCards; tone: string }) {
  if (props.cards === 'photos') {
    return (
      <div className={cn('relative h-[70px] overflow-hidden rounded-[10px]', props.tone)}>
        <span className="absolute end-[16%] top-[16%] size-4 rounded-full bg-white/70" />
        <span className="absolute -bottom-[30%] -start-[10%] h-[70%] w-[80%] rounded-full bg-black/15" />
      </div>
    );
  }
  if (props.cards === 'rows') {
    return (
      <>
        {[0, 1].map((i) => (
          <div key={i} className="flex items-center gap-2">
            <span className="size-[26px] shrink-0 rounded-full bg-muted" />
            <span className={cn('h-1.5 flex-1', LINE)} />
          </div>
        ))}
      </>
    );
  }
  return (
    <>
      <div className="size-[34px] rounded-[9px] bg-muted" />
      <div className={cn('h-1.5 w-full', LINE)} />
    </>
  );
}

function Card(props: { cards: EmptyStateCards; tone: string; className: string }) {
  return (
    <div className={cn('absolute flex w-28 flex-col gap-[9px] rounded-2xl p-2.5', CHIP, props.className)}>
      <CardBody cards={props.cards} tone={props.tone} />
      <div className={cn('h-1.5 w-3/5', LINE)} />
    </div>
  );
}

/**
 * The picture above or beside every empty and error state: a rounded panel,
 * two tilted cards leaning on a big rounded tile with the screen's icon, and
 * a red "!" on the tile when the load failed.
 *
 * Decoration only: the heading and the line under it carry the meaning, so the
 * whole panel is hidden from screen readers.
 */
export function EmptyStateArt({ icon: Icon, cards = 'files', error = false, size = 'full', className }: EmptyStateArtProps) {
  const full = size === 'full';
  return (
    <div
      aria-hidden="true"
      data-testid="empty-state-art"
      data-size={size}
      data-cards={cards}
      className={cn(
        'relative w-full overflow-hidden',
        PANEL,
        full ? 'h-[240px] rounded-[28px] sm:h-[280px]' : 'h-[150px] rounded-3xl',
        className,
      )}
    >
      <Card cards={cards} tone={PHOTO_TONES[0]} className={cn('start-[22px] -rotate-[9deg]', full ? 'top-[14%]' : 'top-[21px]')} />
      <Card cards={cards} tone={PHOTO_TONES[1]} className={cn('end-[18px] rotate-[8deg]', full ? 'top-[8%]' : 'top-3')} />
      <div className={cn('absolute inset-0 flex items-center justify-center', full ? 'pt-[12%]' : 'pt-[18px]')}>
        <div
          className={cn(
            'relative grid place-items-center bg-primary text-primary-foreground shadow-[0_12px_28px_rgba(0,0,0,0.22)]',
            full ? 'size-32 rounded-[32px]' : 'size-[84px] rounded-[24px]',
          )}
        >
          <span
            className={cn(
              'absolute border border-primary-foreground/20',
              full ? 'inset-[7px] rounded-[26px]' : 'inset-[5px] rounded-[19px]',
            )}
          />
          <Icon size={full ? 50 : 34} strokeWidth={1.6} />
          {error && <ErrorBadge size={full ? 'lg' : 'md'} />}
        </div>
      </div>
    </div>
  );
}

/** The red "!" on a tile. Ringed in the card colour so it reads on any panel. */
export function ErrorBadge(props: { size: 'sm' | 'md' | 'lg' }) {
  return (
    <span
      data-testid="empty-state-error-badge"
      className={cn(
        'absolute grid place-items-center rounded-full bg-destructive font-bold leading-none text-destructive-foreground ring-card',
        props.size === 'lg' && '-end-2.5 -top-2.5 size-[38px] text-xl ring-[3px]',
        props.size === 'md' && '-end-2 -top-2 size-7 text-base ring-[3px]',
        props.size === 'sm' && '-end-1.5 -top-1.5 size-5 text-[11px] ring-2',
      )}
    >
      !
    </span>
  );
}

/**
 * The small tile of an inline row: the screen's icon on the primary colour,
 * with the red "!" when the load failed.
 */
export function EmptyStateTile({ icon: Icon, error = false, className }: { icon: LucideIcon; error?: boolean; className?: string }) {
  return (
    <div
      aria-hidden="true"
      data-testid="empty-state-tile"
      className={cn('relative grid size-11 shrink-0 place-items-center rounded-[14px] bg-primary text-primary-foreground', className)}
    >
      <Icon size={20} strokeWidth={1.6} />
      {error && <ErrorBadge size="sm" />}
    </div>
  );
}
