import { useState } from 'react';
import { Check } from 'lucide-react';
import { api } from '@/api/client';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import type { MessageKey } from '@/i18n/keys';

/**
 * The answers, in the order shown, "other" last. The API's list
 * (apps/api/src/lib/heard-from.ts) is the source of truth; its unit test reads
 * this array and fails if the two drift, because an id the API does not know
 * is refused with a 400.
 */
export const HEARD_FROM = [
  'search',
  'ai',
  'youtube',
  'social',
  'community',
  'friend',
  'review_site',
  'app_store',
  'article',
  'ad',
  'other',
] as const;
type HeardFrom = (typeof HEARD_FROM)[number];

const LABELS: Record<HeardFrom, MessageKey> = {
  search: 'welcome.action.heardFromSearch',
  ai: 'welcome.action.heardFromAi',
  youtube: 'welcome.action.heardFromYoutube',
  social: 'welcome.action.heardFromSocial',
  community: 'welcome.action.heardFromCommunity',
  friend: 'welcome.action.heardFromFriend',
  review_site: 'welcome.action.heardFromReviewSite',
  app_store: 'welcome.action.heardFromAppStore',
  article: 'welcome.action.heardFromArticle',
  ad: 'welcome.action.heardFromAd',
  other: 'welcome.action.heardFromOther',
};

const DETAIL_MAX = 200;

interface HeardFromStepProps {
  /**
   * 'tour' is the welcome tour's block: label, "optional" line, roomy buttons.
   * 'strip' is the dashboard prompt: one compact line that wraps.
   */
  variant?: 'tour' | 'strip';
  /**
   * Called once an answer is saved: a pick of anything but "Other", or Save
   * beside the optional "Other" text. The bare "Other" pick is saved too but
   * does not count here, so the strip stays open for the text box.
   */
  onAnswered?: () => void;
}

/**
 * "Where did you hear about dosya?" as one-tap buttons.
 *
 * Buttons, not a dropdown (12-07): a dropdown costs two clicks and hides the
 * choices, and about 3 in 4 people who saw it never answered.
 *
 * Optional in every sense: nothing is pre-selected, the tour's Next and Skip
 * ignore it, and a failed save says nothing - the tour must never stall on a
 * survey. A later pick replaces the answer. "Other" opens a short text box
 * whose text is saved on Save or Enter.
 */
export function HeardFromStep({ variant = 'tour', onAnswered }: HeardFromStepProps = {}) {
  const t = useT();
  const [picked, setPicked] = useState<HeardFrom | null>(null);
  const [detail, setDetail] = useState('');
  const [saved, setSaved] = useState(false);
  const strip = variant === 'strip';

  const save = async (answer: HeardFrom, text = '', done = answer !== 'other') => {
    setSaved(false);
    try {
      await api('/api/onboarding', {
        method: 'PATCH',
        body: JSON.stringify(
          answer === 'other' && text ? { heard_from: answer, heard_from_detail: text } : { heard_from: answer },
        ),
      });
      setSaved(true);
      if (done) onAnswered?.();
    } catch { /* optional question: a lost answer is not worth an error */ }
  };

  const pick = (answer: HeardFrom) => {
    setPicked(answer);
    void save(answer);
  };

  const saveDetail = () => {
    const text = detail.trim();
    // The text is optional, and the pick itself is saved already unless that failed.
    if (text || !saved) void save('other', text, true);
    else onAnswered?.();
  };

  const labelId = strip ? 'heard-from-strip-label' : 'heard-from-label';

  return (
    <div data-testid="heard-from" className={strip ? 'flex flex-wrap items-center gap-x-3 gap-y-2 min-w-0' : undefined}>
      <p className={strip ? 'text-xs font-medium shrink-0' : 'text-sm font-medium mb-1'} id={labelId}>
        {t('welcome.label.whereDidYouHearAboutDosya')}
      </p>
      {!strip && <p className="text-xs text-muted-foreground mb-3">{t('welcome.description.heardFromOptional')}</p>}
      <div role="group" aria-labelledby={labelId} className="flex flex-wrap gap-1.5 min-w-0">
        {HEARD_FROM.map((id) => (
          <button
            key={id}
            type="button"
            data-testid={`heard-from-${id}`}
            aria-pressed={picked === id}
            onClick={() => pick(id)}
            className={cn(
              'rounded-full border font-medium transition-colors',
              strip ? 'h-7 px-2.5 text-xs' : 'h-8 px-3 text-xs',
              picked === id
                ? 'bg-primary text-primary-foreground border-primary'
                : 'bg-background hover:bg-muted/50',
            )}
          >
            {t(LABELS[id])}
          </button>
        ))}
      </div>
      {picked === 'other' && (
        <form
          className={cn('flex items-center gap-2', strip ? 'w-full sm:w-72' : 'mt-2 sm:w-72')}
          onSubmit={(e) => { e.preventDefault(); saveDetail(); }}
        >
          <input
            data-testid="heard-from-detail"
            value={detail}
            maxLength={DETAIL_MAX}
            autoFocus={strip}
            onChange={(e) => { setDetail(e.target.value); setSaved(false); }}
            placeholder={t('welcome.placeholder.heardFromWhere')}
            aria-label={t('welcome.placeholder.heardFromWhere')}
            className={cn('flex-1 px-3 rounded-lg border bg-background text-sm min-w-0', strip ? 'h-8' : 'h-9')}
          />
          <button
            type="submit"
            data-testid="heard-from-save"
            className={cn('px-3 rounded-lg border text-sm font-medium hover:bg-muted/50 shrink-0', strip ? 'h-8' : 'h-9')}
          >
            {t('common.save')}
          </button>
        </form>
      )}
      <p className={cn('text-xs text-muted-foreground', strip ? 'shrink-0' : 'mt-2 h-4')} role="status" aria-live="polite">
        {saved && (
          <span className="inline-flex items-center gap-1">
            <Check className="size-3" aria-hidden="true" /> {t('welcome.status.heardFromThanks')}
          </span>
        )}
      </p>
    </div>
  );
}
