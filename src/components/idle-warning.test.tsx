import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * The workspace idle timeout used to sign people out with no warning. The
 * dialog now opens two minutes before the client's deadline (last foreground
 * request + the bound timeout), "Stay signed in" makes a foreground request,
 * and "Sign out" signs out.
 */

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  api: (...args: unknown[]) => apiMock(...args),
}));
const logout = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@/lib/logout', () => ({ logoutAndRedirect: logout }));

import { IdleWarning, WARN_BEFORE_MS } from './idle-warning';
import { useSession, type SessionUser } from '@/stores/session';
import { __resetIdleActivity, isBackgroundRequest, noteActivity } from '@/lib/idle-activity';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const MIN = 60_000;
const user = (idle: number | null): SessionUser => ({
  id: 'u', name: 'U', email: 'u@x', avatar_url: null, deletion_scheduled_for: null, idle_timeout_minutes: idle,
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-04T10:00:00Z'));
  __resetIdleActivity();
  apiMock.mockReset().mockResolvedValue({ ok: true });
  logout.mockClear();
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  useSession.setState({ user: null });
  vi.useRealTimers();
});

function mount(idle: number | null) {
  useSession.setState({ user: user(idle) });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(<IdleWarning />));
}

const dialog = () => document.querySelector('[data-testid="idle-warning"]');
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === name) as HTMLButtonElement;

describe('IdleWarning', () => {
  it('opens two minutes before a 15-minute timeout, as a labelled dialog', () => {
    noteActivity();
    mount(15);
    advance(15 * MIN - WARN_BEFORE_MS - 1_000);
    expect(dialog()).toBeNull();
    advance(2_000);
    const d = dialog()!;
    expect(d).not.toBeNull();
    expect(d.getAttribute('role')).toBe('dialog');
    expect(d.getAttribute('aria-labelledby')).toBeTruthy();
    expect(document.getElementById(d.getAttribute('aria-labelledby')!)?.textContent).toBe('Still there?');
    expect(button('Stay signed in')).toBeTruthy();
    expect(button('Sign out')).toBeTruthy();
  });

  it('pushes the warning back when there is activity, here or in another tab', () => {
    noteActivity();
    mount(15);
    advance(10 * MIN);
    noteActivity();
    advance(5 * MIN);
    expect(dialog()).toBeNull();

    // Another tab's request reaches this one through localStorage.
    advance(5 * MIN);
    localStorage.setItem('dosya_last_activity_ms', String(Date.now()));
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'dosya_last_activity_ms' })); });
    advance(10 * MIN);
    expect(dialog()).toBeNull();
    advance(3 * MIN);
    expect(dialog()).not.toBeNull();
  });

  it('"Stay signed in" makes a foreground request and closes the warning', async () => {
    noteActivity();
    mount(15);
    advance(14 * MIN);
    expect(dialog()).not.toBeNull();
    await act(async () => { button('Stay signed in').click(); await Promise.resolve(); });
    expect(apiMock).toHaveBeenCalledWith('/api/me');
    advance(1_000);
    expect(dialog()).toBeNull();
    // A fresh full period before the next warning.
    advance(12 * MIN);
    expect(dialog()).toBeNull();
    advance(1 * MIN);
    expect(dialog()).not.toBeNull();
  });

  it('"Sign out" signs out', () => {
    noteActivity();
    mount(15);
    advance(14 * MIN);
    act(() => button('Sign out').click());
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('stays silent for a user no workspace timeout binds (owners, or none set)', () => {
    noteActivity();
    mount(null);
    advance(24 * 60 * MIN);
    expect(dialog()).toBeNull();
  });
});

describe('isBackgroundRequest', () => {
  it('recognises the background header in every HeadersInit shape', () => {
    expect(isBackgroundRequest({ 'X-Dosya-Background': '1' })).toBe(true);
    expect(isBackgroundRequest(new Headers({ 'x-dosya-background': '1' }))).toBe(true);
    expect(isBackgroundRequest([['X-Dosya-Background', '1']])).toBe(true);
    expect(isBackgroundRequest({ 'Content-Type': 'application/json' })).toBe(false);
    expect(isBackgroundRequest(undefined)).toBe(false);
  });
});
