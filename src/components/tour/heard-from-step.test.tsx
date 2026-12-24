import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { HeardFromStep, HEARD_FROM } = await import('./heard-from-step');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  apiMock.mockReset();
});

async function render(props: Parameters<typeof HeardFromStep>[0] = {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<HeardFromStep {...props} />); });
}
const q = (id: string) => container!.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const bodies = () => apiMock.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string));
async function type(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => { setter.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
}

const chip = (id: string) => q(`heard-from-${id}`);
async function choose(id: string) {
  await act(async () => { chip(id).click(); await Promise.resolve(); });
}

describe('HeardFromStep', () => {
  it('shows every answer as a button with nothing picked', async () => {
    await render();
    expect(container!.textContent).toContain('Where did you hear about dosya?');
    expect(container!.textContent).toContain('Optional');
    for (const id of HEARD_FROM) {
      expect(chip(id), id).toBeTruthy();
      expect(chip(id).getAttribute('aria-pressed'), id).toBe('false');
    }
    expect(container!.querySelector('[role="combobox"]')).toBeNull();
    expect(apiMock).not.toHaveBeenCalled();
  });

  it('saves on one tap, and a second tap replaces the answer', async () => {
    apiMock.mockResolvedValue({ ok: true });
    await render();
    await choose('youtube');
    await choose('friend');
    expect(apiMock.mock.calls.every(([p, init]) => p === '/api/onboarding' && (init as RequestInit).method === 'PATCH')).toBe(true);
    expect(bodies()).toEqual([{ heard_from: 'youtube' }, { heard_from: 'friend' }]);
    expect(chip('friend').getAttribute('aria-pressed')).toBe('true');
    expect(chip('youtube').getAttribute('aria-pressed')).toBe('false');
    expect(container!.textContent).toContain('Thanks!');
  });

  it('opens a text box for Other and saves what is typed', async () => {
    apiMock.mockResolvedValue({ ok: true });
    await render();
    expect(q('heard-from-detail')).toBeNull();
    await choose('other');
    await type(q('heard-from-detail') as HTMLInputElement, '  a podcast ');
    await act(async () => { q('heard-from-save').click(); });
    expect(bodies()).toEqual([{ heard_from: 'other' }, { heard_from: 'other', heard_from_detail: 'a podcast' }]);
  });

  it('stays quiet when the save fails', async () => {
    apiMock.mockRejectedValue(new Error('offline'));
    await render();
    await choose('search');
    expect(container!.textContent).not.toContain('Thanks!');
    expect(chip('search').getAttribute('aria-pressed')).toBe('true');
  });

  it('reports an answer, but not a bare Other until its text is saved', async () => {
    apiMock.mockResolvedValue({ ok: true });
    const onAnswered = vi.fn();
    await render({ onAnswered, variant: 'strip' });
    expect(container!.textContent).not.toContain('Optional');
    await choose('other');
    expect(onAnswered).not.toHaveBeenCalled();
    await type(q('heard-from-detail') as HTMLInputElement, 'rclone docs');
    await act(async () => { q('heard-from-save').click(); });
    expect(onAnswered).toHaveBeenCalledTimes(1);
    await choose('ai');
    expect(onAnswered).toHaveBeenCalledTimes(2);
  });

  it('takes Other without a text: the box is optional', async () => {
    apiMock.mockResolvedValue({ ok: true });
    const onAnswered = vi.fn();
    await render({ onAnswered });
    await choose('other');
    await act(async () => { q('heard-from-save').click(); });
    expect(bodies()).toEqual([{ heard_from: 'other' }]);
    expect(onAnswered).toHaveBeenCalledTimes(1);
  });

  it('sends Other again on Save when the first try was lost', async () => {
    apiMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ ok: true });
    const onAnswered = vi.fn();
    await render({ onAnswered });
    await choose('other');
    await act(async () => { q('heard-from-save').click(); });
    expect(bodies()).toEqual([{ heard_from: 'other' }, { heard_from: 'other' }]);
    expect(onAnswered).toHaveBeenCalledTimes(1);
  });
});
