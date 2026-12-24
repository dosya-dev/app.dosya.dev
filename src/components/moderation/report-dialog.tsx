import { useId, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { apiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import { useT } from '@/lib/i18n';
import { richText } from '@/lib/rich-text';
import { toast } from '@/lib/toast';
import {
  REPORT_DETAILS_MAX, REPORT_REASONS, REPORT_REASON_LABEL, submitReport,
  type ReportReason, type ReportTarget,
} from '@/lib/moderation';

/**
 * "Report" for a file, folder, comment or received share (App Review
 * Guideline 1.2), the web form of the phone's Report screen: one reason from
 * the API's fixed list, optional details, Submit. The report goes to the
 * team's abuse queue; the person reported is never told who sent it.
 *
 * Open while `target` is set. The fields reset for each new target because
 * the caller mounts it with `key` or the dialog unmounts its body on close.
 */
export function ReportDialog({ target, onClose }: { target: ReportTarget | null; onClose: () => void }) {
  return (
    <Dialog open={!!target} onOpenChange={(open) => { if (!open) onClose(); }}>
      {target && <ReportForm key={`${target.type}:${target.id}`} target={target} onClose={onClose} />}
    </Dialog>
  );
}

function ReportForm({ target, onClose }: { target: ReportTarget; onClose: () => void }) {
  const t = useT();
  const id = useId();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [sending, setSending] = useState(false);

  const submit = async () => {
    if (!reason || sending) return;
    setSending(true);
    try {
      await submitReport(target, reason, details);
      toast.success(t('moderation.success.thanksForReporting'));
      onClose();
    } catch (err) {
      setSending(false);
      toast.error(t('common.error.somethingWentWrong'), apiErrorMessage(err));
    }
  };

  const legendId = `${id}-reasons`;
  const detailsId = `${id}-details`;
  return (
    <DialogContent className="sm:max-w-md" showCloseButton={!sending} data-testid="report-dialog">
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="grid grid-cols-1 gap-4">
        <DialogHeader>
          <DialogTitle>{t('moderation.heading.whyAreYouReportingThis')}</DialogTitle>
          {target.name && (
            <DialogDescription className="line-clamp-3 break-words" data-testid="report-target">
              {richText(t('moderation.description.youAreReportingName'), {
                name: <span className="font-semibold text-foreground"><bdi>{target.name}</bdi></span>,
              })}
            </DialogDescription>
          )}
        </DialogHeader>

        <RadioGroup
          aria-labelledby={legendId}
          value={reason}
          onValueChange={(v) => setReason(v as ReportReason)}
          disabled={sending}
          className="max-h-72 gap-0.5 overflow-y-auto"
        >
          <span id={legendId} className="sr-only">{t('moderation.heading.whyAreYouReportingThis')}</span>
          {REPORT_REASONS.map((r) => (
            <label key={r} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-muted/50">
              <RadioGroupItem value={r} data-testid={`report-reason-${r}`} />
              {t(REPORT_REASON_LABEL[r])}
            </label>
          ))}
        </RadioGroup>

        <div className="grid gap-1.5">
          <label htmlFor={detailsId} className="text-sm font-medium">{t('moderation.label.detailsOptional')}</label>
          <Textarea
            id={detailsId}
            data-testid="report-details"
            value={details}
            onChange={(e) => setDetails(e.target.value.slice(0, REPORT_DETAILS_MAX))}
            maxLength={REPORT_DETAILS_MAX}
            rows={3}
            disabled={sending}
            dir="auto"
            placeholder={t('moderation.placeholder.anythingThatHelpsUsReviewIt')}
          />
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={sending}>{t('common.cancel')}</Button>
          <Button type="submit" data-testid="report-submit" disabled={!reason || sending}>
            {sending && <Loader2 className="size-4 animate-spin me-1.5" />}
            {t('moderation.action.submitReport')}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
