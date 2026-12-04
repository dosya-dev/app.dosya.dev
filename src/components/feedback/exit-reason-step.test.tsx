import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const { ExitReasonStep } = await import('./exit-reason-step');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove(); root = null; container = null;
});

async function mount(onContinue: (r: unknown) => void, extra: { busy?: boolean; onCancel?: () => void } = {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<ExitReasonStep onContinue={onContinue as never} continueLabel="Continue to cancel" {...extra} />); });
}
const byText = (text: string) => [...document.body.querySelectorAll('button')].find((el) => el.textContent?.trim() === text) as HTMLButtonElement | undefined;
const click = (el: HTMLElement) => act(async () => { el.click(); });

describe('ExitReasonStep', () => {
  it('shows the copy, six reasons and the privacy hint', async () => {
    await mount(vi.fn());
    const t = document.body.textContent!;
    expect(t).toContain("Before you go, what's the main reason?");
    expect(t).toContain('Optional. It helps us fix the right thing.');
    for (const r of ['Too expensive', 'Too slow', 'Missing a feature I need', 'Moving to another service', "I don't use it enough", 'Other']) expect(t).toContain(r);
    expect(t).toContain('Anything else? (optional)');
    expect(t).toContain("Please don't include personal details like passwords or card numbers.");
  });

  it('busy disables Skip and the primary button; Cancel only shows with onCancel and still works', async () => {
    const onContinue = vi.fn(); const onCancel = vi.fn();
    await mount(onContinue);
    expect(byText('Cancel')).toBeUndefined();
    act(() => root!.unmount()); container?.remove();
    await mount(onContinue, { busy: true, onCancel });
    expect(byText('Skip')!.disabled).toBe(true);
    expect(byText('Continue to cancel')!.disabled).toBe(true);
    await click(byText('Cancel')!);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onContinue).not.toHaveBeenCalled();
  });

  it('Skip continues without a reason', async () => {
    const onContinue = vi.fn();
    await mount(onContinue);
    await click(byText('Skip')!);
    expect(onContinue).toHaveBeenCalledExactlyOnceWith(null);
  });

  it('primary is disabled until a reason is picked, then passes reason and trimmed detail', async () => {
    const onContinue = vi.fn();
    await mount(onContinue);
    expect(byText('Continue to cancel')!.disabled).toBe(true);
    await click(byText('Missing a feature I need')!);
    const ta = document.body.querySelector('textarea')!;
    expect(ta.maxLength).toBe(2000);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, '  Shared folders  ');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(byText('Continue to cancel')!);
    expect(onContinue).toHaveBeenCalledExactlyOnceWith({ reason: 'missing_feature', detail: 'Shared folders' });
  });

  it('omits detail when empty', async () => {
    const onContinue = vi.fn();
    await mount(onContinue);
    await click(byText('Too expensive')!);
    await click(byText('Continue to cancel')!);
    expect(onContinue).toHaveBeenCalledExactlyOnceWith({ reason: 'too_expensive' });
  });

  it('picking Other asks what it was, still optional', async () => {
    const onContinue = vi.fn();
    await mount(onContinue);
    await click(byText('Other')!);
    expect(document.body.textContent).toContain('What was it? (optional)');
    expect(document.body.textContent).not.toContain('Anything else? (optional)');
    await click(byText('Continue to cancel')!);
    expect(onContinue).toHaveBeenCalledExactlyOnceWith({ reason: 'other' });
  });

  it('Too slow sends too_slow', async () => {
    const onContinue = vi.fn();
    await mount(onContinue);
    await click(byText('Too slow')!);
    await click(byText('Continue to cancel')!);
    expect(onContinue).toHaveBeenCalledExactlyOnceWith({ reason: 'too_slow' });
  });
});
