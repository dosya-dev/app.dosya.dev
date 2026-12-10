import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiMock = vi.fn(async (..._args: unknown[]) => ({ ok: true }));
vi.mock('@/api/client', () => ({ api: (...args: unknown[]) => apiMock(...args) }));

let locale = 'en';
const listeners = new Set<() => void>();
vi.mock('@/lib/i18n', () => ({
  currentLocale: () => locale,
  onLocaleChange: (fn: () => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
}));

import { useSession, type SessionUser } from '@/stores/session';
import { __resetAccountLocaleSync, startAccountLocaleSync } from './account-locale-sync';

const user = (preferred_language: string): SessionUser =>
  ({ id: 'u_1', name: 'A', email: 'a@b.c', avatar_url: null, deletion_scheduled_for: null, preferred_language }) as SessionUser;

const switchTo = (l: string) => {
  locale = l;
  for (const fn of listeners) fn();
};

beforeEach(() => {
  apiMock.mockClear();
  __resetAccountLocaleSync();
  listeners.clear();
  locale = 'en';
  useSession.setState({ user: null });
});

describe('account locale sync', () => {
  it('sends nothing while signed out', () => {
    locale = 'de';
    const stop = startAccountLocaleSync();
    expect(apiMock).not.toHaveBeenCalled();
    stop();
  });

  it('sends the browser language when the account has another one', () => {
    locale = 'de';
    useSession.setState({ user: user('en') });
    const stop = startAccountLocaleSync();
    expect(apiMock).toHaveBeenCalledTimes(1);
    expect(apiMock).toHaveBeenCalledWith('/api/me/language', { method: 'PUT', body: JSON.stringify({ locale: 'de' }) });
    stop();
  });

  it('sends nothing when the account already has it', () => {
    locale = 'fr';
    useSession.setState({ user: user('fr') });
    const stop = startAccountLocaleSync();
    expect(apiMock).not.toHaveBeenCalled();
    stop();
  });

  it('sends again on a language switch, once per language', () => {
    useSession.setState({ user: user('en') });
    const stop = startAccountLocaleSync();
    switchTo('ja');
    switchTo('ja');
    expect(apiMock).toHaveBeenCalledTimes(1);
    expect(apiMock.mock.calls[0][1]).toEqual({ method: 'PUT', body: JSON.stringify({ locale: 'ja' }) });
    stop();
  });

  it('sends once the user signs in', () => {
    locale = 'tr';
    const stop = startAccountLocaleSync();
    useSession.setState({ user: user('en') });
    expect(apiMock).toHaveBeenCalledTimes(1);
    stop();
  });
});
