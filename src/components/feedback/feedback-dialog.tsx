import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { sendFeedback, type FeedbackTopic } from '@/api/feedback';
import { ApiError } from '@/api/client';
import { toast } from '@/lib/toast';
import { useFeedback } from '@/stores/feedback';
import { useLocale, useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const BODY_MAX = 2000;
const COUNTER_FROM = 1800;
const TOPICS: FeedbackTopic[] = ['idea', 'annoying', 'love', 'other'];

/**
 * "Send feedback": an optional topic chip, one free-text box, Send. Opened from
 * the account menu with openFeedback(); mount once per router tree. A refused
 * send (rate limit, feedback paused) keeps the text and says why inline.
 */
export function FeedbackDialog() {
  const t = useT();
  const { locale } = useLocale();
  const open = useFeedback((s) => s.open);
  const closeFeedback = useFeedback((s) => s.closeFeedback);

  const [topic, setTopic] = useState<FeedbackTopic | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fresh on every open (adjusted during render, as report-problem-dialog does).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) { setTopic(null); setText(''); setSending(false); setError(null); }
  }

  if (!open) return null;

  const labels: Record<FeedbackTopic, string> = {
    idea: t('feedback.label.idea'),
    annoying: t('feedback.label.somethingsAnnoying'),
    love: t('feedback.label.loveIt'),
    other: t('feedback.label.other'),
  };

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    try {
      await sendFeedback({ topic: topic ?? undefined, body, locale });
      closeFeedback();
      toast.success(t('feedback.success.thanksWeGotIt'));
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0;
      setError(
        status === 429 ? t('feedback.error.tooManyMessages')
          : status === 503 ? t('feedback.error.feedbackIsPaused')
            : t('feedback.error.couldNotSendFeedback'),
      );
      setSending(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !sending) closeFeedback(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('feedback.heading.sendFeedback')}</DialogTitle>
          <DialogDescription>{t('feedback.description.tellUsWhatsWorkingWhatIsntOrWhatYouWishDosyaDid')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div role="group" aria-label={t('feedback.accessibility.topic')} className="flex flex-wrap gap-2">
            {TOPICS.map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={topic === id}
                onClick={() => setTopic(topic === id ? null : id)}
                className={cn(
                  'rounded-full border px-3 py-1 text-sm cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  topic === id ? 'bg-foreground text-background border-foreground' : 'bg-card text-foreground hover:bg-accent',
                )}
              >
                {labels[id]}
              </button>
            ))}
          </div>
          <Textarea
            value={text}
            onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setText(e.target.value)}
            placeholder={t('feedback.placeholder.whatIsOnYourMind')}
            rows={5}
            maxLength={BODY_MAX}
            autoFocus
            aria-label={t('feedback.accessibility.yourFeedback')}
          />
          <div className="flex items-start justify-between gap-3 text-xs text-muted-foreground">
            <p>{t('feedback.description.pleaseDontIncludePersonalDetails')}</p>
            {text.length >= COUNTER_FROM && (
              <span data-testid="feedback-counter" className="shrink-0 tabular-nums">
                {t('feedback.label.charactersCount', { count: text.length, max: BODY_MAX })}
              </span>
            )}
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={sending} onClick={closeFeedback}>{t('common.cancel')}</Button>
          <Button onClick={send} disabled={sending || !text.trim()}>{sending ? t('common.status.sending') : t('feedback.action.send')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
