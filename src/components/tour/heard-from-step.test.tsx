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

async function render() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<HeardFromStep />); });
}
const q = (id: string) => container!.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const bodies = () => apiMock.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string));
async function type(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => { setter.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
}

const trigger = () => q('heard-from-select');
// The list renders in a portal on <body>, and base-ui commits a choice on the
// pointer sequence a real click sends, not on a bare click().
async function choose(id: string) {
  await act(async () => { trigger().click(); await Promise.resolve(); });
  const option = document.body.querySelector<HTMLElement>(`[data-testid="heard-from-${id}"]`);
  expect(option, `${id} option`).toBeTruthy();
  await act(async () => {
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      option!.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
    }
    await Promise.resolve();
  });
}

describe('HeardFromStep', () => {
  it('asks the question as a dropdown with nothing picked', async () => {
    await render();
    expect(container!.textContent).toContain('Where did you hear about dosya?');
    expect(container!.textContent).toContain('Optional');
    expect(trigger().getAttribute('role')).toBe('combobox');
    expect(trigger().textContent).toContain('Choose one');
    // No chips on the page itself.
    expect(container!.querySelector('[aria-pressed]')).toBeNull();
    expect(apiMock).not.toHaveBeenCalled();
  });

  it('lists every answer when opened', async () => {
    await render();
    await act(async () => { trigger().click(); await Promise.resolve(); });
    for (const id of HEARD_FROM) expect(document.body.querySelector(`[data-testid="heard-from-${id}"]`), id).toBeTruthy();
  });

  it('saves on pick, and a second pick replaces the answer', async () => {
    apiMock.mockResolvedValue({ ok: true });
    await render();
    await choose('youtube');
    await choose('friend');
    expect(apiMock.mock.calls.every(([p, init]) => p === '/api/onboarding' && (init as RequestInit).method === 'PATCH')).toBe(true);
    expect(bodies()).toEqual([{ heard_from: 'youtube' }, { heard_from: 'friend' }]);
    expect(trigger().textContent).toContain('Friend or colleague');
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
    expect(trigger().textContent).toContain('Search engine');
  });
});
