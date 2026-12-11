import { AlertCircle, RefreshCw, type LucideIcon } from 'lucide-react';
import { EmptyState, type EmptyStateSize } from '@/components/ui/empty-state';
import { friendlyReason } from '@/lib/friendly-reason';
import type { EmptyStateCards } from '@/components/ui/empty-state-art';
import { useT } from '@/lib/i18n';

export interface ErrorStateProps {
  /** What failed to load. Defaults to the generic "We couldn't load this". */
  title?: string;
  /** Why, usually the server's own sentence. Defaults to a generic "please try again". `null` hides it. */
  description?: string | null;
  /** Refetches. Omit only where there is genuinely nothing to retry. */
  onRetry?: () => void;
  /** Dropdowns, dialogs, side panels and wide sidebars: the small picture above the text. */
  compact?: boolean;
  /** One section of a page or a narrow sidebar list: a row card with a small tile. Wins over `compact`. */
  inline?: boolean;
  /** The screen's own icon on the tile. Defaults to a generic alert. */
  icon?: LucideIcon;
  /** What the tilted cards in the picture hint at. */
  cards?: EmptyStateCards;
  className?: string;
}

/**
 * The one error state in the app: a failed load, never an empty one.
 *
 * Before this, a request that failed fell through to the empty copy - the bell
 * said "You're all caught up" when the notifications never arrived - or left a
 * spinner turning forever. Every load failure goes through here so the copy,
 * the retry and the styling stay the same everywhere. It is the empty state's
 * picture with a red badge on the tile and Try again as the main button.
 */
export function ErrorState({ title, description, onRetry, compact = false, inline = false, icon = AlertCircle, cards = 'rows', className }: ErrorStateProps) {
  const t = useT();
  const heading = title || t('common.error.weCouldNotLoadThis');
  const reason = description === null ? null : (friendlyReason(description) || t('common.error.somethingWentWrongPleaseTryAgain'));
  const size: EmptyStateSize = inline ? 'inline' : compact ? 'compact' : 'full';
  const retry = onRetry ? { label: t('common.action.tryAgain'), onClick: onRetry, icon: inline ? undefined : RefreshCw } : undefined;

  return (
    <EmptyState
      role="alert"
      data-testid="error-state"
      icon={icon}
      cards={cards}
      error
      size={size}
      title={heading}
      description={reason}
      // The inline row keeps Try again quiet (outline), the bigger sizes make it the main step.
      primary={inline ? undefined : retry}
      secondary={inline ? retry : undefined}
      className={className}
    />
  );
}
