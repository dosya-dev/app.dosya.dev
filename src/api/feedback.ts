import { api } from './client';
import { APP_VERSION } from '@/lib/bug-report';

// Typed wrappers over /api/feedback/*. Nothing here reaches analytics or Sentry:
// what people type stays between them and us.

export type FeedbackTopic = 'idea' | 'annoying' | 'love' | 'other';
export type ExitContext = 'cancel' | 'cancel_trial' | 'delete_account';
export type ExitReason = 'too_expensive' | 'too_slow' | 'missing_feature' | 'switching' | 'not_using' | 'other';

export interface ClientQuestion {
  id: string;
  type: 'score' | 'choice' | 'text';
  prompt: string;
  options?: { id: string; label: string }[];
  allow_other?: boolean;
}

export interface ClientSurvey {
  id: string;
  questions: ClientQuestion[];
}

export interface SurveyAnswer {
  question_id: string;
  score?: number;
  choice?: string;
  text?: string;
}

const post = (path: string, body: unknown) => api<unknown>(path, { method: 'POST', body: JSON.stringify(body) });

/** Rejects with ApiError: 400, 429 (rate limit) or 503 (feedback paused). */
export async function sendFeedback(input: { topic?: FeedbackTopic; body: string; locale: string }): Promise<void> {
  await post('/api/feedback', { ...input, platform: 'web', app_version: APP_VERSION });
}

/** Fire and forget: a failed exit note must never get in the way of the cancel or delete. */
export function sendExitReason(input: { context: ExitContext; reason: ExitReason; detail?: string }): void {
  try {
    post('/api/feedback/exit', { ...input, platform: 'web', app_version: APP_VERSION }).catch(() => { /* optional */ });
  } catch { /* optional */ }
}

export async function fetchSurvey(locale?: string): Promise<ClientSurvey | null> {
  const q = new URLSearchParams({ platform: 'web' });
  if (locale) q.set('locale', locale);
  const res = await api<{ ok: boolean; survey: ClientSurvey | null }>(`/api/feedback/survey?${q}`);
  return res.survey ?? null;
}

export async function markShown(id: string): Promise<boolean> {
  const res = await api<{ ok: boolean }>(`/api/feedback/survey/${encodeURIComponent(id)}/shown`, {
    method: 'POST', body: JSON.stringify({ platform: 'web' }),
  });
  return res.ok === true;
}

export async function answerSurvey(id: string, answers: SurveyAnswer[]): Promise<void> {
  await post(`/api/feedback/survey/${encodeURIComponent(id)}/answer`, { answers });
}

export async function skipSurvey(id: string): Promise<void> {
  await post(`/api/feedback/survey/${encodeURIComponent(id)}/skip`, {});
}
