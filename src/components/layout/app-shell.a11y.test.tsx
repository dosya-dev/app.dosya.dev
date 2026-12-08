import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter, Link, Outlet, RouterProvider } from 'react-router-dom';
import { axeViolations } from '../../../tests/helpers/axe';

/**
 * The signed-in shell for keyboard and screen reader users: a skip link as
 * the first Tab stop, one banner and one main landmark (not nested), a named
 * navigation landmark, and focus moved to the new page's heading after a
 * navigation (never on the first render).
 */
const boot = vi.fn();
vi.mock('@/lib/boot', () => ({ bootDashboard: (...a: unknown[]) => boot(...a) }));
vi.mock('@/lib/dashboard-query', () => ({ prefetchDashboard: vi.fn() }));
vi.mock('@/lib/session-expiry', () => ({ watchSessionExpiry: () => () => {}, notifyUnauthorized: vi.fn() }));
vi.mock('./dashboard-sidebar', () => ({
  DashboardSidebar: () => (
    <nav aria-label="Main menu"><Link to="/">Dashboard</Link><Link to="/files">Files</Link></nav>
  ),
}));
vi.mock('./dashboard-topbar', () => ({ DashboardTopbar: () => <header><button type="button">Search</button></header> }));
vi.mock('@/components/deletion-banner', () => ({ DeletionBanner: () => null }));
vi.mock('@/components/uploads/upload-dock', () => ({ default: () => null }));
vi.mock('../notifications/notification-poller', () => ({ NotificationPoller: () => null }));
vi.mock('@/components/support/report-problem-dialog', () => ({ ReportProblemDialog: () => null }));
vi.mock('@/components/feedback/feedback-dialog', () => ({ FeedbackDialog: () => null }));
vi.mock('@/components/feedback/survey-host', () => ({ SurveyHost: () => null }));
vi.mock('@/components/support-chat/panel', () => ({ SupportChatPanel: () => null }));
vi.mock('@/components/passkey-prompt', () => ({ default: () => null }));

const { DashboardLayout } = await import('./dashboard-layout');
const { I18nProvider } = await import('@/lib/i18n');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no scrolling; the layout scrolls its main back to the top per route.
  Element.prototype.scrollTo ??= function scrollTo() {};
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null, addEventListener() {}, removeEventListener() {},
    addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as typeof window.matchMedia;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let router: ReturnType<typeof createMemoryRouter> | null = null;
beforeEach(() => {
  boot.mockReset();
  boot.mockResolvedValue({ authed: true, redirect: null, themePref: null, activeWorkspaceId: null, maintenance: null });
});
afterEach(() => { if (root) act(() => root!.unmount()); container?.remove(); root = null; container = null; });

const frame = () => act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); });

async function render(path = '/') {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  router = createMemoryRouter([{
    element: <I18nProvider initial="en"><Outlet /></I18nProvider>,
    children: [{
      element: <DashboardLayout />,
      children: [
        { path: '/', element: <h1>Dashboard</h1> },
        { path: '/files', element: <><h1>Files</h1><p>listing</p></> },
        { path: '/rename', element: <input aria-label="Name" autoFocus /> },
      ],
    }],
  }], { initialEntries: [path] });
  await act(async () => { root!.render(<RouterProvider router={router!} />); });
  for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); });
  await frame();
  return container!;
}

const focusables = () => Array.from(document.querySelectorAll<HTMLElement>('a[href], button, input, [tabindex]:not([tabindex="-1"])'));

describe('app shell landmarks and focus', () => {
  it('has a skip link as the first Tab stop that moves focus to the one main', async () => {
    const c = await render();
    const skip = focusables()[0];
    expect(skip.tagName).toBe('A');
    expect(skip.textContent).toBe('Skip to main content');
    expect(skip.getAttribute('href')).toBe('#main-content');
    await act(async () => { skip.click(); });
    const main = c.querySelector('main')!;
    expect(main.id).toBe('main-content');
    expect(document.activeElement).toBe(main);
  });

  it('has one main, with the banner and the navigation outside it', async () => {
    const c = await render();
    expect(c.querySelectorAll('main')).toHaveLength(1);
    const main = c.querySelector('main')!;
    expect(main.querySelector('header, nav')).toBeNull();
    expect(c.querySelector('header')!.closest('main')).toBeNull();
    expect(c.querySelector('nav[aria-label]')).not.toBeNull();
  });

  it('leaves focus alone on the first render', async () => {
    await render('/files');
    expect(document.activeElement).toBe(document.body);
  });

  it('moves focus to the new page heading after a navigation', async () => {
    const c = await render('/');
    (c.querySelector('nav a[href="/files"]') as HTMLElement).focus();
    await act(async () => { await router!.navigate('/files'); });
    await frame();
    expect(document.activeElement?.tagName).toBe('H1');
    expect(document.activeElement?.textContent).toBe('Files');
    // Focusable only until focus leaves it.
    expect(document.activeElement?.getAttribute('tabindex')).toBe('-1');
  });

  it('keeps focus a page already put inside itself', async () => {
    await render('/');
    await act(async () => { await router!.navigate('/rename'); });
    await frame();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Name');
  });

  it('passes axe', async () => {
    await render('/files');
    expect(await axeViolations()).toEqual([]);
  });
});
