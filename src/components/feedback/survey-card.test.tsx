import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ClientSurvey } from '@/api/feedback';

const { SurveyCard } = await import('./survey-card');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove(); root = null; container = null;
});

const onAnswer = vi.fn();
const onSkip = vi.fn();
const onClose = vi.fn();

async function mount(survey: ClientSurvey) {
  onAnswer.mockReset(); onSkip.mockReset(); onClose.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<SurveyCard survey={survey} onAnswer={onAnswer} onSkip={onSkip} onClose={onClose} />); });
}
const q = <T extends Element>(sel: string) => document.body.querySelector<T>(sel);
const byText = (text: string) => [...document.body.querySelectorAll('button, label, p, h4, span')].find((el) => el.textContent?.trim() === text) as HTMLElement | undefined;
const click = (el: Element | undefined | null) => act(async () => { (el as HTMLElement).click(); });
async function type(el: HTMLInputElement | HTMLTextAreaElement, text: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const SCORE = { id: 'q1', type: 'score' as const, prompt: 'How likely are you to recommend dosya?' };
const CHOICE = {
  id: 'q2', type: 'choice' as const, prompt: 'What should we build next?', allow_other: true,
  options: [{ id: 'a', label: 'Faster sync' }, { id: 'b', label: 'Better search' }],
};
const TEXT = { id: 'q3', type: 'text' as const, prompt: 'Anything else?' };

describe('SurveyCard', () => {
  it('score: 11 buttons, ends, Send submits the score', async () => {
    await mount({ id: 's', questions: [SCORE] });
    expect(document.body.querySelectorAll('[data-score]').length).toBe(11);
    expect(byText('Not likely')).toBeTruthy();
    expect(byText('Very likely')).toBeTruthy();
    expect((byText('Send') as HTMLButtonElement).disabled).toBe(true);
    await click(q('[data-score="9"]'));
    await click(byText('Send'));
    expect(onAnswer).toHaveBeenCalledWith([{ question_id: 'q1', score: 9 }]);
  });

  it('score 0 is a valid answer', async () => {
    await mount({ id: 's', questions: [SCORE] });
    await click(q('[data-score="0"]'));
    await click(byText('Send'));
    expect(onAnswer).toHaveBeenCalledWith([{ question_id: 'q1', score: 0 }]);
  });

  it('choice with Other sends choice other plus text', async () => {
    await mount({ id: 's', questions: [CHOICE] });
    await click(byText('Other'));
    expect((byText('Send') as HTMLButtonElement).disabled).toBe(true);
    await type(q<HTMLInputElement>('input[type="text"]')!, 'Dark mode');
    await click(byText('Send'));
    expect(onAnswer).toHaveBeenCalledWith([{ question_id: 'q2', choice: 'other', text: 'Dark mode' }]);
  });

  it('choice without allow_other has no Other row', async () => {
    await mount({ id: 's', questions: [{ ...CHOICE, allow_other: false }] });
    expect(byText('Other')).toBeUndefined();
    await click(byText('Better search'));
    await click(byText('Send'));
    expect(onAnswer).toHaveBeenCalledWith([{ question_id: 'q2', choice: 'b' }]);
  });

  it('text shows the privacy hint and sends trimmed text', async () => {
    await mount({ id: 's', questions: [TEXT] });
    expect(byText("Please don't include personal details like passwords or card numbers.")).toBeTruthy();
    await type(q<HTMLTextAreaElement>('textarea')!, '  hello  ');
    await click(byText('Send'));
    expect(onAnswer).toHaveBeenCalledWith([{ question_id: 'q3', text: 'hello' }]);
  });

  it('multi-question: progress, Next, one Send at the end with everything', async () => {
    await mount({ id: 's', questions: [SCORE, CHOICE] });
    expect(byText('1 of 2')).toBeTruthy();
    expect(byText('Next')).toBeTruthy();
    await click(q('[data-score="7"]'));
    await click(byText('Next'));
    expect(onAnswer).not.toHaveBeenCalled();
    expect(byText('2 of 2')).toBeTruthy();
    await click(byText('Faster sync'));
    await click(byText('Send'));
    expect(onAnswer).toHaveBeenCalledWith([{ question_id: 'q1', score: 7 }, { question_id: 'q2', choice: 'a' }]);
  });

  it('Skip on q2 sends q1 answer then closes', async () => {
    await mount({ id: 's', questions: [SCORE, CHOICE] });
    await click(q('[data-score="7"]'));
    await click(byText('Next'));
    await click(byText('Skip'));
    expect(onSkip).toHaveBeenCalledWith([{ question_id: 'q1', score: 7 }]);
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it('Skip on q1 sends nothing but skips', async () => {
    await mount({ id: 's', questions: [SCORE] });
    await click(byText('Skip'));
    expect(onSkip).toHaveBeenCalledWith([]);
  });

  it('✕ calls skip', async () => {
    await mount({ id: 's', questions: [SCORE] });
    await click(q('button[aria-label="Dismiss"]'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onAnswer).not.toHaveBeenCalled();
  });
});
