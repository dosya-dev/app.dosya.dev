import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { buttonVariants } from '@/components/ui/button';
import { EmptyStateArt, EmptyStateTile, type EmptyStateCards } from '@/components/ui/empty-state-art';
import { cn } from '@/lib/utils';
import { useT } from '@/lib/i18n';
import { friendlyReason } from '@/lib/friendly-reason';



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
  const t = useT();
  const level = headingLevel ?? (size === 'full' ? 2 : 3);
  // A failed load never shows the server's own wording ("Internal error").
  if (error && typeof description === 'string' && friendlyReason(description) === undefined) {
    description = t('common.error.somethingWentWrongPleaseTryAgain');
  }

  if (size === 'inline') {
    const hasActions = Boolean(primary || secondary || actions);
    return (
      <div role={role} data-testid={testId} data-size="inline" className={cn('flex flex-col gap-2 px-1 py-2', className)}>
        <div className="flex items-start gap-3">
          <EmptyStateTile icon={icon} error={error} />
          <div className="min-w-0 flex-1 space-y-0.5 pt-[5px]">
            <Heading level={level} className="text-[13px] font-medium leading-snug text-foreground">{title}</Heading>
            {description && <p dir="auto" className="break-words text-xs leading-relaxed text-muted-foreground">{description}</p>}
          </div>
        </div>
        {hasActions && (
          <Actions primary={primary} secondary={secondary} extra={actions} small className="ps-11 [&>*]:h-7 [&>*]:px-3 [&>*]:text-xs" />
        )}
      </div>
    );
  }

  if (size === 'compact') {
    return (
      <div role={role} data-testid={testId} data-size="compact" className={cn('flex flex-col items-center gap-3 px-5 py-7 text-center', className)}>
        <EmptyStateArt icon={icon} cards={cards} error={error} size="compact" />
        <div className="flex max-w-[300px] flex-col gap-1">
          <Heading level={level} className="text-[15px] font-semibold leading-snug text-foreground">{title}</Heading>
          {description && <p dir="auto" className="break-words text-[13px] leading-relaxed text-muted-foreground">{description}</p>}
        </div>
        <Actions primary={primary} secondary={secondary} extra={actions} small className="justify-center" />
      </div>
    );
  }

  return (
    <div
      role={role}
      data-testid={testId}
      data-size="full"
      className={cn('flex w-full flex-col items-center px-4 pb-12 pt-[min(12vh,96px)] text-center', className)}
    >
      <EmptyStateArt icon={icon} cards={cards} error={error} size="full" />
      <div className="mt-5 flex max-w-[420px] flex-col items-center gap-1.5">
        <Heading level={level} className="text-xl font-semibold leading-snug tracking-tight text-foreground text-balance">
          {title}
        </Heading>
        {description && <p dir="auto" className="text-sm leading-relaxed text-muted-foreground text-pretty">{description}</p>}
      </div>
      <Actions primary={primary} secondary={secondary} extra={actions} small className="mt-5 justify-center" />
    </div>
  );
}
