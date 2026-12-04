import { useState } from 'react';
import { Check } from 'lucide-react';
import { api } from '@/api/client';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useT } from '@/lib/i18n';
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

const isHeardFrom = (v: unknown): v is HeardFrom => (HEARD_FROM as readonly unknown[]).includes(v);

/**
 * "Where did you hear about dosya?" on the tour's first page.
 *
 * Optional in every sense: nothing is pre-selected, Next and Skip ignore it,
 * and a failed save says nothing - the tour must never stall on a survey.
 * A dropdown with "Choose one" showing until a pick; picking saves, and a
 * later pick replaces the answer. "Other" opens a short text box whose text
 * is saved on Save or Enter.
 */
export function HeardFromStep() {
  const t = useT();
  const [picked, setPicked] = useState<HeardFrom | null>(null);
  const [detail, setDetail] = useState('');
  const [saved, setSaved] = useState(false);

  const save = async (answer: HeardFrom, text?: string) => {
    setSaved(false);
    try {
      await api('/api/onboarding', {
        method: 'PATCH',
        body: JSON.stringify(
          answer === 'other' && text ? { heard_from: answer, heard_from_detail: text } : { heard_from: answer },
        ),
      });
      setSaved(true);
    } catch { /* optional question: a lost answer is not worth an error */ }
  };

  const pick = (answer: HeardFrom) => {
    setPicked(answer);
    void save(answer);
  };

  const saveDetail = () => {
    const text = detail.trim();
    if (text) void save('other', text);
  };

  return (
    <div data-testid="heard-from">
      <p className="text-sm font-medium mb-1" id="heard-from-label">{t('welcome.label.whereDidYouHearAboutDosya')}</p>
      <p className="text-xs text-muted-foreground mb-3">{t('welcome.description.heardFromOptional')}</p>
      <Select
        value={picked}
        onValueChange={(v) => { if (isHeardFrom(v)) pick(v); }}
        items={HEARD_FROM.map((id) => ({ value: id, label: t(LABELS[id]) }))}
      >
        <SelectTrigger
          data-testid="heard-from-select"
          aria-labelledby="heard-from-label"
          className="w-full sm:w-72 h-9 rounded-lg px-3 text-sm bg-background"
        >
          <SelectValue placeholder={t('welcome.placeholder.heardFromChoose')} />
        </SelectTrigger>
        <SelectContent>
          {HEARD_FROM.map((id) => (
            <SelectItem key={id} value={id} data-testid={`heard-from-${id}`} className="text-sm">
              {t(LABELS[id])}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {picked === 'other' && (
        <form
          className="mt-2 flex items-center gap-2 sm:w-72"
          onSubmit={(e) => { e.preventDefault(); saveDetail(); }}
        >
          <input
            data-testid="heard-from-detail"
            value={detail}
            maxLength={DETAIL_MAX}
            onChange={(e) => { setDetail(e.target.value); setSaved(false); }}
            placeholder={t('welcome.placeholder.heardFromWhere')}
            aria-label={t('welcome.placeholder.heardFromWhere')}
            className="flex-1 h-9 px-3 rounded-lg border bg-background text-sm min-w-0"
          />
          <button
            type="submit"
            data-testid="heard-from-save"
            disabled={!detail.trim()}
            className="h-9 px-3 rounded-lg border text-sm font-medium hover:bg-muted/50 disabled:opacity-50 shrink-0"
          >
            {t('common.save')}
          </button>
        </form>
      )}
      <p className="mt-2 h-4 text-xs text-muted-foreground" role="status" aria-live="polite">
        {saved && (
          <span className="inline-flex items-center gap-1">
            <Check className="size-3" aria-hidden="true" /> {t('welcome.status.heardFromThanks')}
          </span>
        )}
      </p>
    </div>
  );
}
