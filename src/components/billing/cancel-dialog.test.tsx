import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const cancelSubscription = vi.fn(async () => ({ ok: true }));
vi.mock('@/api/billing', () => ({ cancelSubscription: () => cancelSubscription() }));
const sendExitReason = vi.fn();
vi.mock('@/api/feedback', () => ({ sendExitReason: (...a: unknown[]) => sendExitReason(...a) }));

import { CancelSubscriptionDialog } from './cancel-dialog';

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  cancelSubscription.mockReset(); cancelSubscription.mockResolvedValue({ ok: true });
  sendExitReason.mockReset();
});

const longDate = (unix: number) =>
  new Date(unix * 1000).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

function data(trialEnd: number | null, usedBytes = 1024 ** 3) {
  const end = Math.floor(Date.now() / 1000) + 5 * 86400;
  return {
    plan: { id: 'starter', name: 'Starter' },
    usage: { used_bytes: usedBytes },
    subscription: { status: 'active', current_period_end: end, has_subscription: true, cancel_at_period_end: false, grace_period_end: null, trial_end: trialEnd ? end : null },
  } as never;
}

async function render(d: never, skip = true, onCancelled: () => void = () => {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<CancelSubscriptionDialog data={d} onClose={() => {}} onCancelled={onCancelled} />); });
  if (skip) await press('Skip');
}
const button = (text: string) => [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
const press = (text: string) => act(async () => { button(text)!.click(); });

const bodyText = () => document.body.textContent!;

describe('cancel dialog', () => {
  it('speaks about the trial while one is running', async () => {
    const d = data(1);
    await render(d);
    const date = longDate((d as { subscription: { trial_end: number } }).subscription.trial_end);
    const t = bodyText();
    expect(t).toContain('Cancel your trial?');
    expect(t).toContain(`You won't be charged. Your plan stays on until ${date} and then your account returns to the free plan with 5 GB. Nothing is deleted.`);
    expect(t).toContain('Keep my trial');
    expect(t).toContain('Cancel trial');
    expect(t).not.toContain('grace period');
  });

  it('keeps the over-limit warning in the trial copy when usage exceeds the free limit', async () => {
    await render(data(1, 8 * 1024 ** 3));
    const t = bodyText();
    expect(t).toContain('Cancel your trial?');
    expect(t).toContain('You are using 8 GB.');
    expect(t).toContain('you will not be able to upload anything new while you are over the Free limit.');
  });

  it('no over-limit warning in the trial copy when usage fits', async () => {
    await render(data(1));
    expect(bodyText()).not.toContain('over the Free limit');
  });

  it('keeps today\'s copy outside a trial', async () => {
    await render(data(null));
    const t = bodyText();
    expect(t).toContain('Cancel subscription?');
    expect(t).toContain('Keep subscription');
    expect(t).not.toContain('Cancel your trial?');
  });

  it('shows the reason step first, with the confirm screen behind it', async () => {
    await render(data(null), false);
    expect(bodyText()).toContain("Before you go, what's the main reason?");
    expect(bodyText()).not.toContain('Cancel subscription?');
    await press('Skip');
    expect(bodyText()).toContain('Cancel subscription?');
    expect(sendExitReason).not.toHaveBeenCalled();
  });

  it('Skip continues without a reason and the cancel sends nothing', async () => {
    await render(data(null));
    await press('Cancel subscription');
    expect(cancelSubscription).toHaveBeenCalledTimes(1);
    expect(sendExitReason).not.toHaveBeenCalled();
  });

  it('sends cancel after the cancel succeeds', async () => {
    await render(data(null), false);
    await press('Too expensive');
    await press('Continue to cancel');
    expect(sendExitReason).not.toHaveBeenCalled();
    await press('Cancel subscription');
    expect(sendExitReason).toHaveBeenCalledExactlyOnceWith({ context: 'cancel', reason: 'too_expensive' });
  });

  it('trial cancel sends cancel_trial after cancel succeeds', async () => {
    await render(data(1), false);
    await press('Moving to another service');
    await press('Continue to cancel');
    await press('Cancel trial');
    expect(sendExitReason).toHaveBeenCalledExactlyOnceWith({ context: 'cancel_trial', reason: 'switching' });
  });

  it('does not send a reason when the cancel fails', async () => {
    cancelSubscription.mockRejectedValue(new Error('boom'));
    await render(data(null), false);
    await press('Too expensive');
    await press('Continue to cancel');
    await press('Cancel subscription');
    expect(sendExitReason).not.toHaveBeenCalled();
  });

  it('sendExitReason throwing does not block the cancel or show an error', async () => {
    sendExitReason.mockImplementation(() => { throw new Error('nope'); });
    const onCancelled = vi.fn();
    await render(data(null), false, onCancelled);
    await press('Too expensive');
    await press('Continue to cancel');
    await press('Cancel subscription');
    expect(onCancelled).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('p.text-destructive')).toBeNull();
  });
});
