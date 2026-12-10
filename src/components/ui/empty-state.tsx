import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { buttonVariants } from '@/components/ui/button';
import { EmptyStateArt, EmptyStateTile, type EmptyStateCards } from '@/components/ui/empty-state-art';
import { cn } from '@/lib/utils';

/**
 * `full`: a page or tab with nothing in it, text beside the picture on wide
 * screens and under it on narrow ones. `compact`: dropdowns, dialogs, side
 * panels and wide sidebars, a small picture above the text. `inline`: one
 * section of a page or a sidebar list, a row card with a small tile.
 */
export type EmptyStateSize = 'full' | 'compact' | 'inline';

/** One button of an empty or error state. `to` renders a router link, otherwise a button. */
export interface EmptyStateAction {
  label: string;
  onClick?: () => void;
  to?: string;
  icon?: LucideIcon;
  disabled?: boolean;
  testId?: string;
}

export interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  /** One line on what this view is for. Skip it when the title says everything. */
  description?: string | null;
  /** The main next step, drawn as a filled pill. */
  primary?: EmptyStateAction;
  /** A second step, drawn as an outline pill. */
  secondary?: EmptyStateAction;
  /** Free-form buttons or links, for callers that need more than two pills. Rendered after `primary`/`secondary`. */
  actions?: ReactNode;
  size?: EmptyStateSize;
  /** What the tilted cards in the picture hint at. */
  cards?: EmptyStateCards;
  /** A failed load: adds the red badge. Use ErrorState rather than setting this directly. */
  error?: boolean;
  /** Heading level. Defaults to h2 for `full`, h3 otherwise. */
  headingLevel?: 2 | 3 | 4;
  role?: 'alert' | 'status';
  className?: string;
  'data-testid'?: string;
}

const PILL = 'rounded-full';

function pillClass(kind: 'primary' | 'secondary', small: boolean): string {
  return cn(
    buttonVariants({ variant: kind === 'primary' ? 'default' : 'outline' }),
    PILL,
    kind === 'primary' && 'hover:bg-primary/85',
    small ? 'h-9 px-4 text-[13px]' : 'h-10 px-[18px] text-sm',
  );
}

function ActionButton(props: { action: EmptyStateAction; kind: 'primary' | 'secondary'; small: boolean }) {
  const { action, kind, small } = props;
  const Icon = action.icon;
  const content = (
    <>
      {Icon && <Icon className="size-4" aria-hidden="true" />}
      {action.label}
    </>
  );
  if (action.to && !action.disabled) {
    return (
      <Link to={action.to} onClick={action.onClick} className={pillClass(kind, small)} data-testid={action.testId}>
        {content}
      </Link>
    );
  }
  return (
    <button
      type="button"
      onClick={action.onClick}
      disabled={action.disabled}
      className={pillClass(kind, small)}
      data-testid={action.testId}
    >
      {content}
    </button>
  );
}

function Actions(props: { primary?: EmptyStateAction; secondary?: EmptyStateAction; extra?: ReactNode; small: boolean; className?: string }) {
  if (!props.primary && !props.secondary && !props.extra) return null;
  return (
    <div data-testid="empty-state-actions" className={cn('flex flex-wrap items-center gap-2', props.className)}>
      {props.primary && <ActionButton action={props.primary} kind="primary" small={props.small} />}
      {props.secondary && <ActionButton action={props.secondary} kind="secondary" small={props.small} />}
      {props.extra}
    </div>
  );
}

function Heading(props: { level: 2 | 3 | 4; className: string; children: ReactNode }) {
  const Tag = `h${props.level}` as 'h2' | 'h3' | 'h4';
  return <Tag className={props.className}>{props.children}</Tag>;
}

/**
 * The one empty state in the app, in the Vault style: a picture of two tilted
 * cards leaning on a black tile with the screen's icon, a heading, one line of
 * help and the natural next step. ErrorState is the same component with the
 * red badge and a Try again.
 *
 * Every empty view used to be a dead end - a line of grey text and nothing to
 * do. Sharing one primitive keeps them from drifting into different layouts and
 * different tones.
 */
export function EmptyState({
  icon,
  title,
  description,
  primary,
  secondary,
  actions,
  size = 'full',
  cards = 'files',
  error = false,
  headingLevel,
  role,
  className,
  'data-testid': testId = 'empty-state',
}: EmptyStateProps) {
  const level = headingLevel ?? (size === 'full' ? 2 : 3);

  if (size === 'inline') {
    return (
      <div
        role={role}
        data-testid={testId}
        data-size="inline"
        className={cn('flex flex-wrap items-center gap-3 rounded-[20px] border bg-card p-3', className)}
      >
        <EmptyStateTile icon={icon} error={error} />
        <div className="min-w-0 flex-1 space-y-0.5">
          <Heading level={level} className="text-sm font-semibold leading-snug text-foreground">{title}</Heading>
          {description && <p dir="auto" className="break-words text-xs leading-relaxed text-muted-foreground">{description}</p>}
        </div>
        <Actions primary={primary} secondary={secondary} extra={actions} small className="shrink-0" />
      </div>
    );
  }

  if (size === 'compact') {
    return (
      <div role={role} data-testid={testId} data-size="compact" className={cn('flex flex-col gap-3.5 p-4', className)}>
        <EmptyStateArt icon={icon} cards={cards} error={error} size="compact" />
        <div className="flex flex-col gap-1">
          <Heading level={level} className="text-base font-bold leading-snug text-foreground">{title}</Heading>
          {description && <p dir="auto" className="break-words text-sm leading-relaxed text-muted-foreground">{description}</p>}
        </div>
        <Actions primary={primary} secondary={secondary} extra={actions} small />
      </div>
    );
  }

  return (
    <div role={role} data-testid={testId} data-size="full" className={cn('@container w-full px-4 py-8 sm:px-6 sm:py-12', className)}>
      <div className="mx-auto grid w-full max-w-[920px] grid-cols-1 items-center gap-8 @2xl:grid-cols-2 @2xl:gap-11">
        <EmptyStateArt icon={icon} cards={cards} error={error} size="full" className="@2xl:order-last" />
        <div className="flex flex-col items-start gap-3.5">
          <Heading level={level} className="text-[26px] font-bold leading-tight tracking-tight text-foreground @2xl:text-[32px]">
            {title}
          </Heading>
          {description && <p dir="auto" className="max-w-[440px] text-[15px] leading-relaxed text-muted-foreground">{description}</p>}
          <Actions primary={primary} secondary={secondary} extra={actions} small={false} className="mt-1.5" />
        </div>
      </div>
    </div>
  );
}
