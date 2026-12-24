import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast }));

const { ReportDialog } = await import('./report-dialog');
const { BlockDialog } = await import('./block-dialog');
const { ApiError } = await import('@/api/client');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // base-ui forwards a click on the radio's span to its hidden input with
  // `new PointerEvent('click')`, which jsdom does not implement.
  if (typeof window.PointerEvent === 'undefined') {
    class PointerEventPolyfill extends MouseEvent {
      pointerId: number;
      pointerType: string;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 0;
        this.pointerType = init.pointerType ?? 'mouse';
      }
    }
    (window as unknown as { PointerEvent: typeof PointerEventPolyfill }).PointerEvent = PointerEventPolyfill;
  }
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  apiMock.mockReset();
  Object.values(toast).forEach((f) => f.mockReset());
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
});

async function flush() {
  for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

async function mount(el: React.ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(el); });
  await flush();
}

const byTestId = <T extends HTMLElement = HTMLElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`);
async function click(el: Element | null) {
  expect(el).not.toBeNull();
  await act(async () => { (el as HTMLElement).click(); });
  await flush();
}

const target = { type: 'file' as const, id: 'f1', name: 'invoice.pdf', workspaceId: 'w1', reportedUserId: 'u2' };

describe('ReportDialog', () => {
  it('asks why, names the target and lists every reason', async () => {
    await mount(createElement(ReportDialog, { target, onClose: () => {} }));
    const dialog = byTestId('report-dialog')!;
    expect(dialog.textContent).toContain('Why are you reporting this?');
    expect(byTestId('report-target')!.textContent).toBe('You are reporting invoice.pdf. Our team reviews every report.');
    for (const label of ['Illegal content', 'Child sexual abuse', 'Malware or virus', 'Phishing or scam', 'Harassment or bullying',
      'Hate speech', 'Sexual content', 'Private information', 'Copyright violation', 'Spam', 'Something else']) {
      expect(dialog.textContent).toContain(label);
    }
    expect(dialog.querySelector('[role="radiogroup"]')?.getAttribute('aria-labelledby')).toBeTruthy();
    expect(dialog.querySelector('textarea')?.labels?.[0]?.textContent).toBe('Details (optional)');
  });

  it('keeps Submit off until a reason is picked, then files the report and thanks the user', async () => {
    apiMock.mockResolvedValue({ ok: true, reference: 'ct_1' });
    const onClose = vi.fn();
    await mount(createElement(ReportDialog, { target, onClose }));
    expect(byTestId<HTMLButtonElement>('report-submit')!.disabled).toBe(true);

    await click(byTestId('report-reason-spam'));
    expect(byTestId<HTMLButtonElement>('report-submit')!.disabled).toBe(false);
    await click(byTestId('report-submit'));

    expect(apiMock).toHaveBeenCalledWith('/api/reports', {
      method: 'POST',
      body: JSON.stringify({ target_type: 'file', target_id: 'f1', reason: 'spam', target_name: 'invoice.pdf', workspace_id: 'w1', reported_user_id: 'u2' }),
    });
    expect(toast.success).toHaveBeenCalledWith('Thanks for reporting. Our team will review it.');
    expect(onClose).toHaveBeenCalled();
  });

  it('stays open and says why when the report is refused', async () => {
    apiMock.mockRejectedValue(new ApiError(429, JSON.stringify({ error: 'Too many requests' })));
    const onClose = vi.fn();
    await mount(createElement(ReportDialog, { target, onClose }));
    await click(byTestId('report-reason-other'));
    await click(byTestId('report-submit'));
    expect(toast.error).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(byTestId<HTMLButtonElement>('report-submit')!.disabled).toBe(false);
  });

  // jsdom has no layout, so this asserts the class: the form is a grid of its
  // own inside the dialog, and without a column it is as wide as the name.
  it('keeps its buttons in the dialog when the name has 255 characters', async () => {
    const name = 'n'.repeat(255);
    await mount(createElement(ReportDialog, { target: { ...target, name }, onClose: () => {} }));
    expect(byTestId('report-target')!.textContent).toContain(name);
    expect(byTestId('report-submit')!.closest('form')!.className.split(' ')).toContain('grid-cols-1');
  });

  it('renders nothing without a target', async () => {
    await mount(createElement(ReportDialog, { target: null, onClose: () => {} }));
    expect(byTestId('report-dialog')).toBeNull();
  });
});

describe('BlockDialog', () => {
  it('confirms with "Are you sure?" and what blocking does, focus on Cancel', async () => {
    await mount(createElement(BlockDialog, { request: { target: { userId: 'u2' }, name: 'Ada' }, onClose: () => {} }));
    const dialog = byTestId('block-dialog')!;
    expect(dialog.textContent).toContain('Are you sure?');
    expect(dialog.textContent).toContain("You are blocking Ada. You won't see their comments, shares or invites, and they won't be told.");
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(document.activeElement?.textContent).toBe('Cancel');
  });

  it('uses the nameless sentence when the person is unknown', async () => {
    await mount(createElement(BlockDialog, { request: { target: { inviteToken: 'tok' }, name: null }, onClose: () => {} }));
    expect(byTestId('block-dialog')!.textContent).toContain('You are blocking this person.');
  });

  it('blocks, says so and lets the caller refetch', async () => {
    apiMock.mockResolvedValue({ ok: true });
    const onClose = vi.fn();
    const onBlocked = vi.fn();
    await mount(createElement(BlockDialog, { request: { target: { userId: 'u2' }, name: 'Ada' }, onClose, onBlocked }));
    await click(byTestId('block-confirm'));
    expect(apiMock).toHaveBeenCalledWith('/api/me/blocks', { method: 'POST', body: JSON.stringify({ user_id: 'u2' }) });
    expect(toast.success).toHaveBeenCalledWith('Blocked');
    expect(onClose).toHaveBeenCalled();
    expect(onBlocked).toHaveBeenCalled();
  });

  it('does not report success when the block is refused', async () => {
    apiMock.mockRejectedValue(new ApiError(409, JSON.stringify({ error: 'You can block at most 500 people' })));
    const onBlocked = vi.fn();
    await mount(createElement(BlockDialog, { request: { target: { userId: 'u2' }, name: 'Ada' }, onClose: () => {}, onBlocked }));
    await click(byTestId('block-confirm'));
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalled();
    expect(onBlocked).not.toHaveBeenCalled();
  });
});
