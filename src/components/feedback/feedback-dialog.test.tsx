import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const sendFeedback = vi.fn();
vi.mock('@/api/feedback', () => ({ sendFeedback: (...a: unknown[]) => sendFeedback(...a) }));
const toastSuccess = vi.fn();
vi.mock('@/lib/toast', () => ({ toast: { success: (...a: unknown[]) => toastSuccess(...a), error: vi.fn(), info: vi.fn() } }));

const { FeedbackDialog } = await import('./feedback-dialog');
const { openFeedback, useFeedback } = await import('@/stores/feedback');
const { ApiError } = await import('@/api/client');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove(); root = null; container = null;
  sendFeedback.mockReset(); toastSuccess.mockReset();
  act(() => useFeedback.getState().closeFeedback());
});

async function mountOpen() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<FeedbackDialog />); });
  await act(async () => { openFeedback(); });
}
const q = <T extends Element>(sel: string) => document.body.querySelector<T>(sel);
const byText = (text: string) => [...document.body.querySelectorAll('button, p, span')].find((el) => el.textContent?.trim() === text) as HTMLElement | undefined;
async function type(text: string) {
  const ta = q<HTMLTextAreaElement>('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, text);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('FeedbackDialog', () => {
  it('Send disabled until text', async () => {
    await mountOpen();
    expect((byText('Send') as HTMLButtonElement).disabled).toBe(true);
    await type('   ');
    expect((byText('Send') as HTMLButtonElement).disabled).toBe(true);
    await type('hello');
    expect((byText('Send') as HTMLButtonElement).disabled).toBe(false);
    expect(byText("Please don't include personal details like passwords or card numbers.")).toBeTruthy();
  });

  it('sends topic idea and body', async () => {
    sendFeedback.mockResolvedValue(undefined);
    await mountOpen();
    await act(async () => { byText('Idea')!.click(); });
    await type('  dark mode please ');
    await act(async () => { byText('Send')!.click(); });
    expect(sendFeedback).toHaveBeenCalledTimes(1);
    expect(sendFeedback.mock.calls[0][0]).toMatchObject({ topic: 'idea', body: 'dark mode please' });
    expect(toastSuccess).toHaveBeenCalledWith('Thanks, we got it.');
    expect(q('[role="dialog"]')).toBeNull();
  });

  it('tapping the selected chip again clears the topic', async () => {
    sendFeedback.mockResolvedValue(undefined);
    await mountOpen();
    await act(async () => { byText('Love it')!.click(); });
    await act(async () => { byText('Love it')!.click(); });
    await type('x');
    await act(async () => { byText('Send')!.click(); });
    expect(sendFeedback.mock.calls[0][0].topic).toBeUndefined();
  });

  it('429 keeps text and shows error', async () => {
    sendFeedback.mockRejectedValue(new ApiError(429, JSON.stringify({ error: 'Too many requests' })));
    await mountOpen();
    await type('keep me');
    await act(async () => { byText('Send')!.click(); });
    expect(q('[role="dialog"]')).toBeTruthy();
    expect(q<HTMLTextAreaElement>('textarea')!.value).toBe('keep me');
    expect(q('[role="alert"]')?.textContent).toContain('a lot of feedback');
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it('503 shows the paused message', async () => {
    sendFeedback.mockRejectedValue(new ApiError(503, JSON.stringify({ error: 'Feedback is paused' })));
    await mountOpen();
    await type('hi');
    await act(async () => { byText('Send')!.click(); });
    expect(q('[role="alert"]')?.textContent).toContain('paused');
    expect(q<HTMLTextAreaElement>('textarea')!.value).toBe('hi');
  });

  it('shows the counter from 1800 characters', async () => {
    await mountOpen();
    await type('a'.repeat(1799));
    expect(q('[data-testid="feedback-counter"]')).toBeNull();
    await type('a'.repeat(1800));
    expect(q('[data-testid="feedback-counter"]')?.textContent).toContain('1,800');
  });
});
