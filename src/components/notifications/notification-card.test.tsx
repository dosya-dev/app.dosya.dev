import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@/lib/i18n';
import { useNotifications } from '@/stores/notifications';
import { NotificationCard } from './notification-card';
import { axeViolations } from '../../../tests/helpers/axe';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

const markItemRead = vi.fn(async () => {});
const dismissItem = vi.fn(async () => {});
beforeEach(() => {
  markItemRead.mockClear();
  dismissItem.mockClear();
  useNotifications.setState({ markItemRead, dismissItem, setOpen: () => {} } as never);
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => { if (root) act(() => root!.unmount()); container?.remove(); root = null; container = null; });

const item = {
  id: 'n1', title: 'Report.pdf was shared with you', body: 'Ada shared a file', icon: null, category: 'files',
  priority: 'normal', created_at: 1_700_000_000, read_at: null, link_path: '/files',
  actions: JSON.stringify([{ label: 'Open', handler: 'navigate', params: { path: '/files' } }]),
};

async function mount(card: Record<string, unknown> = item) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<I18nProvider initial="en"><MemoryRouter><main><NotificationCard item={card as never} /></main></MemoryRouter></I18nProvider>);
  });
}

const invite = {
  ...item, id: 'n2', type: 'team_invite_received', title: 'Ada invited you to Acme', body: null,
  actor_name: 'Ada', link_path: '/invite/tok_abc', actions: null,
};

describe('NotificationCard', () => {
  it('opens through a real button; the action and dismiss buttons are siblings, not nested in it', async () => {
    await mount();
    const main = container!.querySelector('button.font-medium') as HTMLButtonElement;
    expect(main.tagName).toBe('BUTTON');
    expect(main.querySelector('button')).toBeNull();
    expect(container!.querySelector('[role=button]')).toBeNull();
    expect(main.getAttribute('aria-describedby')).toBe('notification-n1-body');
    await act(async () => { main.click(); });
    expect(markItemRead).toHaveBeenCalledWith('n1');
  });

  it('says unread in words, not only with the dot', async () => {
    await mount();
    const main = container!.querySelector('button.font-medium')!;
    expect(main.textContent).toContain('Unread');
    expect(main.querySelector('.sr-only')).not.toBeNull();
  });

  it('dismiss is named and does not open the notification', async () => {
    await mount();
    const dismiss = container!.querySelector('button[aria-label="Dismiss"]') as HTMLButtonElement;
    await act(async () => { dismiss.click(); });
    expect(dismissItem).toHaveBeenCalledWith('n1');
    expect(markItemRead).not.toHaveBeenCalled();
  });

  it('passes axe', async () => {
    await mount();
    expect(await axeViolations()).toEqual([]);
  });

  it('offers no Block on an ordinary notification', async () => {
    await mount({ ...item, type: 'share_received' });
    expect([...container!.querySelectorAll('button')].some((b) => b.textContent === 'Block this person')).toBe(false);
  });

  it('blocks the inviter behind a workspace invitation after "Are you sure?", then dismisses it', async () => {
    apiMock.mockReset();
    apiMock.mockResolvedValue({ ok: true });
    await mount(invite);
    const block = [...container!.querySelectorAll('button')].find((b) => b.textContent === 'Block this person')!;
    expect(block).toBeTruthy();
    await act(async () => { block.click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const dialog = document.querySelector<HTMLElement>('[data-testid="block-dialog"]')!;
    expect(dialog.textContent).toContain('Are you sure?');
    expect(dialog.textContent).toContain('You are blocking Ada.');
    expect(markItemRead).not.toHaveBeenCalled();
    await act(async () => { dialog.querySelector<HTMLElement>('[data-testid="block-confirm"]')!.click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(apiMock).toHaveBeenCalledWith('/api/me/blocks', { method: 'POST', body: JSON.stringify({ invite_token: 'tok_abc' }) });
    expect(dismissItem).toHaveBeenCalledWith('n2');
  });
});
