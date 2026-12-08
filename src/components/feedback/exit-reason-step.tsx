import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import type { ExitReason } from '@/api/feedback';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const DETAIL_MAX = 2000;
const REASONS: ExitReason[] = ['too_expensive', 'too_slow', 'missing_feature', 'switching', 'not_using', 'other'];

export interface ExitReasonAnswer { reason: ExitReason; detail?: string }

/**
 * Optional "what's the main reason?" step shown before a cancel or an account
 * delete. `onContinue(null)` means Skip. Skip is always enabled and nothing here
 * waits on the network: this only collects the answer, the caller sends it after
 * the cancel or delete has succeeded. `inDialog` swaps the heading for the
 * dialog's own title and description so the dialog keeps its accessible name.
 */
export function ExitReasonStep({ onContinue, continueLabel, inDialog = false, busy = false, onCancel }: {
  onContinue: (answer: ExitReasonAnswer | null) => void;
  continueLabel: string;
  inDialog?: boolean;
  /** The caller is already working (e.g. sending a code): Skip and Continue are disabled. */
  busy?: boolean;
  /** Shows a Cancel that leaves the flow without doing anything. */
  onCancel?: () => void;
}) {
  const t = useT();
  const [reason, setReason] = useState<ExitReason | null>(null);
  const [detail, setDetail] = useState('');

  const labels: Record<ExitReason, string> = {
    too_expensive: t('feedback.label.tooExpensive'),
    too_slow: t('feedback.label.tooSlow'),
    missing_feature: t('feedback.label.missingAFeatureINeed'),
    switching: t('feedback.label.movingToAnotherService'),
    not_using: t('feedback.label.iDontUseItEnough'),
    other: t('feedback.label.other'),
  };

  const title = t('feedback.heading.beforeYouGoWhatsTheMainReason');
  const subtitle = t('feedback.description.optionalItHelpsUsFixTheRightThing');

  // Picking Other asks what it was, so an Other with no words is less likely. Still optional.
  const detailLabel = reason === 'other' ? t('feedback.label.whatWasItOptional') : t('feedback.label.anythingElseOptional');

  const submit = () => {
    if (!reason || busy) return;
    const text = detail.trim();
    onContinue(text ? { reason, detail: text } : { reason });
  };

  return (
    <div className="space-y-4">
      {inDialog ? (
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{subtitle}</DialogDescription>
        </DialogHeader>
      ) : (
        <div>
          <p className="text-sm font-medium">{title}</p>
          <p className="text-xs text-muted-foreground mt-0.5">{subtitle}</p>
        </div>
      )}

      <div role="radiogroup" aria-label={title} className="space-y-2">
        {REASONS.map((id) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={reason === id}
            onClick={() => setReason(id)}
            className={cn(
              'flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-start text-sm cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
              reason === id ? 'border-foreground bg-accent' : 'bg-card hover:bg-accent',
            )}
          >
            <span
              aria-hidden
              className={cn('size-4 shrink-0 rounded-full border', reason === id ? 'border-4 border-foreground' : 'border-input-border')}
            />
            {labels[id]}
          </button>
        ))}
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-medium" htmlFor="exit-reason-detail">{detailLabel}</label>
        <Textarea
          id="exit-reason-detail"
          value={detail}
          onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setDetail(e.target.value)}
          rows={2}
          maxLength={DETAIL_MAX}
        />
        <p className="text-xs text-muted-foreground">{t('feedback.description.pleaseDontIncludePersonalDetails')}</p>
      </div>

      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          {onCancel ? (
            <button
              type="button"
              onClick={onCancel}
              data-testid="exit-reason-cancel"
              className="text-sm text-muted-foreground underline underline-offset-4 cursor-pointer hover:text-foreground"
            >
              {t('common.action.cancel')}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => onContinue(null)}
            disabled={busy}
            className="text-sm text-muted-foreground underline underline-offset-4 cursor-pointer hover:text-foreground disabled:opacity-50 disabled:cursor-default"
          >
            {t('feedback.action.skip')}
          </button>
        </div>
        <Button variant="outline" onClick={submit} disabled={!reason || busy}>{continueLabel}</Button>
      </div>
    </div>
  );
}
