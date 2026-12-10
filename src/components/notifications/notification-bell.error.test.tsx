import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

const fetchList = vi.fn();
vi.mock('@/api/notifications', () => ({
  fetchList: (...a: unknown[]) => fetchList(...a),
  fetchSummary: vi.fn(async () => ({ unread: 0, latest: null })),
  markRead: vi.fn(), markAllRead: vi.fn(), dismiss: vi.fn(), runAction: vi.fn(),
}));

const { NotificationBell } = await import('./notification-bell');
const { default: NotificationsPage } = await import('@/pages/notifications');
const { useNotifications } = await import('@/stores/notifications');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const tryAgain = () => [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'));

describe('notifications: a failed load', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;
  afterEach(() => {
    if (root) act(() => root!.unmount());
    container?.remove();
    root = null; container = null;
    fetchList.mockReset();
    useNotifications.setState({ items: [], open: false, loading: false, loadError: null });
  });

  async function render(node: React.ReactNode) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root!.render(<MemoryRouter>{node}</MemoryRouter>); });
  }

  it('the bell shows the error with Try again, not "all caught up", and Try again refetches', async () => {
    fetchList.mockRejectedValueOnce(new Error('offline'));
    await render(<NotificationBell />);
    await act(async () => { useNotifications.getState().setOpen(true); });
    await flush();
    expect(document.body.textContent).toContain("We couldn't load your notifications");
    expect(document.body.textContent).not.toContain("You're all caught up");

    fetchList.mockResolvedValueOnce({ items: [], nextBefore: null });
    await act(async () => { tryAgain()!.click(); });
    await flush();
    expect(fetchList).toHaveBeenCalledTimes(2);
    expect(document.body.textContent).toContain("You're all caught up");
  });

  it('the page shows the error, not "nothing here yet", and Try again refetches', async () => {
    fetchList.mockRejectedValueOnce(new Error('offline'));
    await render(<NotificationsPage />);
    await flush();
    expect(container!.textContent).toContain("We couldn't load your notifications");
    expect(container!.querySelector('[data-testid="error-state"]')).not.toBeNull();

    fetchList.mockResolvedValueOnce({ items: [], nextBefore: null });
    await act(async () => { tryAgain()!.click(); });
    await flush();
    expect(fetchList).toHaveBeenCalledTimes(2);
    expect(container!.querySelector('[data-testid="error-state"]')).toBeNull();
  });
});
