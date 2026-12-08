import { useState } from 'react';
import { X, MessageSquare } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { ClientQuestion, ClientSurvey, SurveyAnswer } from '@/api/feedback';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const TEXT_MAX = 2000;
const SCORES = Array.from({ length: 11 }, (_, i) => i);

type Draft = { score?: number; choice?: string; other?: string; text?: string };

function toAnswer(q: ClientQuestion, d: Draft): SurveyAnswer | null {
  if (q.type === 'score') return d.score === undefined ? null : { question_id: q.id, score: d.score };
  if (q.type === 'choice') {
    if (!d.choice) return null;
    if (d.choice === 'other') {
      const text = d.other?.trim();
      return text ? { question_id: q.id, choice: 'other', text } : null;
    }
    return { question_id: q.id, choice: d.choice };
  }
  const text = d.text?.trim();
  return text ? { question_id: q.id, text } : null;
}

interface Props {
  survey: ClientSurvey;
  onAnswer: (answers: SurveyAnswer[]) => void;
  onSkip: (answers: SurveyAnswer[]) => void;
  onClose: (answers: SurveyAnswer[]) => void;
}

/**
 * Bottom-right survey card. Never blocks anything: Skip and the close button are
 * always there. Answers are kept until the last question, then sent together;
 * skipping part-way sends what was already answered first.
 */
export function SurveyCard({ survey, onAnswer, onSkip, onClose }: Props) {
  const t = useT();
  const [index, setIndex] = useState(0);
  const [done, setDone] = useState<SurveyAnswer[]>([]);
  const [draft, setDraft] = useState<Draft>({});

  const total = survey.questions.length;
  const q = survey.questions[index];
  if (!q) return null;
  const current = toAnswer(q, draft);
  const last = index === total - 1;

  const advance = () => {
    if (!current) return;
    const all = [...done, current];
    if (last) { onAnswer(all); return; }
    setDone(all);
    setDraft({});
    setIndex(index + 1);
  };

  return (
    <section
      aria-label={t('feedback.label.quickQuestion')}
      className="fixed bottom-4 end-4 z-40 w-[min(330px,calc(100vw-2rem))] rounded-2xl border bg-card p-4 text-card-foreground shadow-xl motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-3 motion-safe:duration-200"
    >
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5 font-semibold text-primary-text">
          <MessageSquare className="size-3.5" aria-hidden="true" />
          {t('feedback.label.quickQuestion')}
        </span>
        <span className="flex items-center gap-2.5">
          {total > 1 && (
            <>
              <span className="flex gap-1" aria-hidden="true">
                {survey.questions.map((sq, i) => (
                  <i key={sq.id} className={cn('block h-1 w-4 rounded-full', i <= index ? 'bg-primary' : 'bg-border')} />
                ))}
              </span>
              <span className="sr-only">{t('feedback.label.questionProgress', { current: index + 1, total })}</span>
              <span aria-hidden="true">{t('feedback.label.questionProgress', { current: index + 1, total })}</span>
            </>
          )}
          <button
            type="button"
            aria-label={t('feedback.accessibility.dismiss')}
            onClick={() => onClose(done)}
            className="cursor-pointer rounded p-0.5 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </span>
      </div>

      <h4 className="mt-2.5 text-[15px] font-semibold leading-snug">{q.prompt}</h4>

      <div className="mt-3">
        {q.type === 'score' && (
          <>
            <div role="group" aria-label={t('feedback.accessibility.score')} className="grid grid-cols-11 gap-1">
              {SCORES.map((n) => (
                <button
                  key={n}
                  type="button"
                  data-score={n}
                  aria-pressed={draft.score === n}
                  onClick={() => setDraft({ score: n })}
                  className={cn(
                    'cursor-pointer rounded-md border py-1.5 text-xs font-medium tabular-nums outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                    draft.score === n ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-accent',
                  )}
                >
                  {n}
                </button>
              ))}
            </div>
            <div className="mt-1.5 flex justify-between text-[11px] text-muted-foreground">
              <span>{t('feedback.label.notLikely')}</span>
              <span>{t('feedback.label.veryLikely')}</span>
            </div>
          </>
        )}

        {q.type === 'choice' && (
          <div role="radiogroup" aria-label={q.prompt} className="space-y-1.5">
            {(q.options ?? []).map((o) => (
              <ChoiceRow key={o.id} label={o.label} selected={draft.choice === o.id} onSelect={() => setDraft({ choice: o.id })} />
            ))}
            {q.allow_other && (
              <>
                <ChoiceRow label={t('feedback.label.other')} selected={draft.choice === 'other'} onSelect={() => setDraft({ choice: 'other', other: draft.other })} />
                {draft.choice === 'other' && (
                  <input
                    type="text"
                    autoFocus
                    maxLength={TEXT_MAX}
                    value={draft.other ?? ''}
                    onChange={(e) => setDraft({ choice: 'other', other: e.target.value })}
                    aria-label={t('feedback.label.other')}
                    className="w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                )}
              </>
            )}
          </div>
        )}

        {q.type === 'text' && (
          <Textarea
            value={draft.text ?? ''}
            onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setDraft({ text: e.target.value })}
            placeholder={t('feedback.placeholder.whatIsOnYourMind')}
            rows={3}
            maxLength={TEXT_MAX}
            aria-label={q.prompt}
          />
        )}

        {(q.type === 'text' || (q.type === 'choice' && draft.choice === 'other')) && (
          <p className="mt-1.5 text-xs text-muted-foreground">{t('feedback.description.pleaseDontIncludePersonalDetails')}</p>
        )}
      </div>

      <div className="mt-3.5 flex items-center justify-between">
        <button
          type="button"
          onClick={() => onSkip(done)}
          className="cursor-pointer rounded text-[13px] font-medium text-muted-foreground underline underline-offset-4 decoration-border outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t('feedback.action.skip')}
        </button>
        <Button size="sm" disabled={!current} onClick={advance}>
          {last ? t('feedback.action.send') : t('feedback.action.next')}
        </Button>
      </div>
    </section>
  );
}

function ChoiceRow({ label, selected, onSelect }: { label: string; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        'flex w-full cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-start text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
        selected ? 'border-primary bg-primary/10 font-semibold' : 'bg-card hover:bg-accent',
      )}
    >
      <span className={cn('size-[15px] shrink-0 rounded-full border-[1.5px]', selected ? 'border-[4.5px] border-primary' : 'border-muted-foreground/50')} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}
