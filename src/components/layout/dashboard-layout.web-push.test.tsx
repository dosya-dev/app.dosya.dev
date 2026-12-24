import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';

/**
 * The server stops the notifications of a browser with the sign-in they were
 * posted with. So the signed-in start has to post them for the one it has now,
 * or they would end with the first session for good.
 */
const boot = vi.fn();
vi.mock('@/lib/boot', () => ({ bootDashboard: (...a: unknown[]) => boot(...a) }));
vi.mock('@/lib/dashboard-query', () => ({ prefetchDashboard: vi.fn() }));
vi.mock('@/lib/session-expiry', () => ({ watchSessionExpiry: () => () => {}, notifyUnauthorized: vi.fn() }));
vi.mock('@/lib/account-locale-sync', () => ({ startAccountLocaleSync: () => () => {} }));
vi.mock('./dashboard-sidebar', () => ({ DashboardSidebar: () => null }));
vi.mock('./dashboard-topbar', () => ({ DashboardTopbar: () => null }));
vi.mock('@/components/deletion-banner', () => ({ DeletionBanner: () => null }));
vi.mock('@/components/uploads/upload-dock', () => ({ default: () => null }));
vi.mock('../notifications/notification-poller', () => ({ NotificationPoller: () => null }));
vi.mock('@/components/support/report-problem-dialog', () => ({ ReportProblemDialog: () => null }));
vi.mock('@/components/ui/sidebar', () => ({
  SidebarProvider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SidebarInset: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import { DashboardLayout } from './dashboard-layout';
import { useSession } from '@/stores/session';
import { pushBrowser, removePushBrowser } from '@/lib/web-push.test-helper';

let root: Root | null = null;
let container: HTMLDivElement;
let posted: string[] = [];

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  posted = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).endsWith('/api/notifications/push/subscribe')) posted.push(JSON.parse(String(init?.body)).endpoint);
    return Response.json({ ok: true });
  }));
});
afterEach(() => {
  act(() => root?.unmount());
  container.remove();
  root = null;
  removePushBrowser();
  vi.unstubAllGlobals();
  useSession.setState({ user: null });
  localStorage.clear();
});

async function open(authed: boolean) {
  boot.mockImplementation(async () => {
    if (authed) useSession.setState({ user: { id: 'u_1', email: 'a@x.test', name: 'A' } as never });
    return { authed, redirect: authed ? null : '/login', themePref: null, activeWorkspaceId: null, maintenance: null };
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const router = createMemoryRouter([
    { element: <DashboardLayout />, children: [{ path: '/', element: <p>dashboard page</p> }] },
    { path: '/login', element: <p>login</p> },
  ]);
  await act(async () => { root!.render(<RouterProvider router={router} />); });
  for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); });
}

describe('DashboardLayout and the notifications of the browser', () => {
  it('posts them for the sign-in it starts with', async () => {
    const browser = pushBrowser({ subscribed: true });
    await open(true);
    expect(container.textContent).toContain('dashboard page');
    expect(posted).toEqual([browser.endpoint]);
  });

  it('posts nothing while nobody is signed in', async () => {
    pushBrowser({ subscribed: true });
    await open(false);
    expect(posted).toEqual([]);
  });
});
