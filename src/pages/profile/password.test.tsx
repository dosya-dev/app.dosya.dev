// The Password page tells what the server said about two-factor sign-in, and
// nothing when it said nothing. Changing the password asks about everything
// that would stay signed in: API keys and connected AI apps.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => ({
  req: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock('@/api/req', () => ({ req: h.req }));
vi.mock('@/lib/toast', () => ({ toast: h.toast }));

const { default: PasswordPage } = await import('./password');

const NOW = Math.floor(Date.now() / 1000);
const DAY = 86_400;
const DOWN = { ok: false, error: 'Service temporarily unavailable' };
const TFA_OFF = { ok: true, method: null, totp_enabled: false, recovery_codes_remaining: 0 };
const TFA_ON = { ok: true, method: 'totp', totp_enabled: true, recovery_codes_remaining: 7 };

/** What each path answers in the running test; a function may wait. */
let answers: Record<string, unknown>;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // base-ui's Checkbox forwards a click with `new PointerEvent('click')`, which jsdom lacks.
  if (typeof window.PointerEvent === 'undefined') {
    class PointerEventPolyfill extends MouseEvent { pointerId = 0; pointerType = 'mouse'; }
    (window as unknown as { PointerEvent: typeof PointerEventPolyfill }).PointerEvent = PointerEventPolyfill;
  }
});

let root: Root | null = null;
let container: HTMLDivElement;
beforeEach(() => {
  answers = { '/api/me/2fa/status': TFA_OFF, '/api/me/api-keys': { ok: true, keys: [] }, '/api/me/ai-connections': { ok: true, connections: [] } };
  for (const f of Object.values(h.toast)) f.mockReset();
  h.req.mockReset();
  h.req.mockImplementation(async (path: string) => {
    const a = answers[path];
    return typeof a === 'function' ? a() : (a ?? { ok: true });
  });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
});

const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<MemoryRouter><PasswordPage user={{ has_password: true } as never} reloadUser={async () => {}} /></MemoryRouter>);
  });
  await flush();
}
const page = () => container.textContent ?? '';
const button = (text: string) => [...document.body.querySelectorAll('button')].filter((b) => b.textContent?.trim() === text).at(-1);
const click = async (text: string) => { await act(async () => { button(text)!.click(); }); await flush(); };
const type = (label: string, value: string) => act(async () => {
  const el = document.body.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
});
const asked = (path: string) => h.req.mock.calls.filter(([p]) => p === path).length;
const deferred = <T,>() => { let resolve!: (v: T) => void; const promise = new Promise<T>((r) => { resolve = r; }); return { promise, resolve }; };

describe('Two-factor sign-in on the Password page', () => {
  it('says that the status could not be loaded, never that it is not enabled', async () => {
    answers['/api/me/2fa/status'] = DOWN;
    await mount();
    expect(page()).not.toContain('Not enabled');
    expect(button('Enable email 2FA')).toBeUndefined();
    expect(button('Enable authenticator')).toBeUndefined();
    expect(page()).toContain('Service temporarily unavailable');

    answers['/api/me/2fa/status'] = TFA_ON;
    await click('Try again');
    expect(asked('/api/me/2fa/status')).toBe(2);
    expect(page()).toContain('Enabled via authenticator app');
    expect(page()).not.toContain('Service temporarily unavailable');
  });

  it('says nothing about it while the answer is on its way', async () => {
    const status = deferred<unknown>();
    answers['/api/me/2fa/status'] = () => status.promise;
    await mount();
    expect(page()).not.toContain('Not enabled');
    expect(button('Enable email 2FA')).toBeUndefined();
    // The password itself can be changed meanwhile.
    expect(button('Change password')).toBeTruthy();
    await act(async () => { status.resolve(TFA_OFF); });
    await flush();
    expect(page()).toContain('Not enabled');
    expect(button('Enable email 2FA')).toBeTruthy();
  });

  it('does not go on saying "enabled" after it was turned off and the new status cannot be read', async () => {
    answers['/api/me/2fa/status'] = TFA_ON;
    await mount();
    await click('Disable');
    await type('Current password', 'old passphrase here');
    answers['/api/me/2fa/status'] = DOWN;
    await click('Disable 2FA');
    expect(page()).not.toContain('Enabled via authenticator app');
    expect(page()).toContain('Service temporarily unavailable');
  });
});

describe('Two-factor sign-in right after a change', () => {
  const disable = async () => {
    await click('Disable');
    await type('Current password', 'old passphrase here');
    await click('Disable 2FA');
  };

  it('no longer says "enabled" once the server turned it off, however slow the new status is', async () => {
    answers['/api/me/2fa/status'] = TFA_ON;
    await mount();
    const status = deferred<unknown>();
    answers['/api/me/2fa/status'] = () => status.promise;
    await disable();
    expect(h.toast.success).toHaveBeenCalledTimes(1);
    expect(page()).not.toContain('Enabled via authenticator app');
    expect(page()).not.toContain('codes remaining');
    expect(page()).not.toContain('Not enabled');
    expect(button('Disable')).toBeUndefined();
    await act(async () => { status.resolve(TFA_OFF); });
    await flush();
    expect(page()).toContain('Not enabled');
  });

  it('reads the status again when turning it off failed, as the server may have done it', async () => {
    answers['/api/me/2fa/status'] = TFA_ON;
    await mount();
    answers['/api/me/2fa/disable'] = () => { answers['/api/me/2fa/status'] = TFA_OFF; return { ok: false, error: 'Failed to fetch' }; };
    await disable();
    expect(h.toast.error).toHaveBeenCalledTimes(1);
    expect(page()).not.toContain('Enabled via authenticator app');
    expect(page()).toContain('Not enabled');
  });

  it('is not turned back to "enabled" by an older answer that comes late', async () => {
    answers['/api/me/2fa/status'] = TFA_ON;
    await mount();
    const old = deferred<unknown>();
    answers['/api/me/2fa/status'] = () => old.promise;
    answers['/api/me/2fa/disable'] = { ok: false, error: 'Failed to fetch' };
    await disable();
    answers['/api/me/2fa/status'] = TFA_OFF;
    answers['/api/me/2fa/disable'] = { ok: true };
    await click('Disable 2FA');
    expect(page()).toContain('Not enabled');
    await act(async () => { old.resolve(TFA_ON); });
    await flush();
    expect(page()).toContain('Not enabled');
  });
});

describe('Changing the password: "Also sign out apps and API keys"', () => {
  const key = (id: string, over: Partial<{ last_used_at: number | null; expires_at: number | null }> = {}) => ({ id, name: id, last_used_at: NOW - DAY, expires_at: null, ...over });
  const quiet = (id: string) => key(id, { last_used_at: NOW - 31 * DAY });
  const app = (id: string) => ({ id, clientName: id, workspaceId: 'w', workspaceName: 'Acme', scopes: ['files.read'], createdAt: NOW - 200 * DAY });
  const signedIn = (keys: unknown[], connections: unknown[]) => {
    answers['/api/me/api-keys'] = { ok: true, keys };
    answers['/api/me/ai-connections'] = { ok: true, connections };
  };
  const box = () => document.body.querySelector<HTMLElement>('[data-testid="revoke-api-keys"]');
  const ticked = () => box()!.getAttribute('aria-checked');
  const dialogText = () => document.body.querySelector('[role=dialog]')?.textContent ?? '';
  const KEYS_SENTENCE = 'stop working until you create a new key';
  const open = async () => { await mount(); await click('Change password'); };
  const submit = async () => {
    await type('Current password', 'old passphrase here');
    await type('New password', 'new passphrase here');
    await type('Confirm new password', 'new passphrase here');
    await click('Change password');
    const call = h.req.mock.calls.find(([p]) => p === '/api/me/password');
    return call && JSON.parse((call[1] as RequestInit).body as string).revoke_api_keys;
  };

  it('asks when only AI apps are connected, and starts ticked, as nobody can see when they were last used', async () => {
    signedIn([], [app('one'), app('two')]);
    await open();
    expect(dialogText()).toContain('Also sign out apps and API keys (2 active)');
    // Nothing here uses a key, so nothing is said about keys.
    expect(dialogText()).not.toContain(KEYS_SENTENCE);
    expect(ticked()).toBe('true');
    expect(await submit()).toBe(true);
  });

  it('leaves them connected when the box is unticked', async () => {
    signedIn([], [app('one')]);
    await open();
    await act(async () => { box()!.click(); });
    expect(await submit()).toBe(false);
  });

  it('starts the same for AI apps next to a key that has run out', async () => {
    signedIn([key('expired', { expires_at: NOW - DAY })], [app('one')]);
    await open();
    expect(dialogText()).toContain('(1 active)');
    expect(ticked()).toBe('true');
  });

  it('counts working keys only when no AI app is connected', async () => {
    signedIn([key('busy'), quiet('quiet'), key('expired', { expires_at: NOW - DAY })], []);
    await open();
    expect(dialogText()).toContain('(2 active)');
    expect(dialogText()).toContain(KEYS_SENTENCE);
    expect(ticked()).toBe('true');
    expect(await submit()).toBe(true);
  });

  it('counts both, and the working keys decide how the box starts', async () => {
    signedIn([key('busy')], [app('one'), app('two')]);
    await open();
    expect(dialogText()).toContain('(3 active)');
    expect(dialogText()).toContain(KEYS_SENTENCE);
    expect(ticked()).toBe('false');
    expect(await submit()).toBe(false);
  });

  it('stays ticked for a key that went quiet, with AI apps connected too', async () => {
    signedIn([quiet('quiet')], [app('one')]);
    await open();
    expect(dialogText()).toContain('(2 active)');
    expect(ticked()).toBe('true');
    expect(await submit()).toBe(true);
  });

  it('does not ask when nothing is signed in that way', async () => {
    signedIn([key('expired', { expires_at: NOW - DAY })], []);
    await open();
    expect(box()).toBeNull();
    expect(await submit()).toBe(false);
  });

  for (const [name, path] of [['API keys', '/api/me/api-keys'], ['AI apps', '/api/me/ai-connections']] as const) {
    it(`signs everything out when the ${name} cannot be read`, async () => {
      signedIn([key('busy')], [app('one')]);
      answers[path] = DOWN;
      await open();
      expect(box()).toBeNull();
      expect(await submit()).toBe(true);
    });
  }

  it('waits for both answers before the password can be sent', async () => {
    const apps = deferred<unknown>();
    signedIn([], []);
    answers['/api/me/ai-connections'] = () => apps.promise;
    await open();
    expect(button('Change password')!.disabled).toBe(true);
    await act(async () => { apps.resolve({ ok: true, connections: [app('one')] }); });
    await flush();
    expect(button('Change password')!.disabled).toBe(false);
    expect(dialogText()).toContain('(1 active)');
  });

  for (const path of ['/api/me/api-keys', '/api/me/ai-connections']) {
    it(`stops waiting after eight seconds when ${path} does not answer, and signs everything out`, async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        signedIn([key('busy')], [app('one')]);
        const silent = deferred<unknown>();
        answers[path] = () => silent.promise;
        await open();
        await act(async () => { await vi.advanceTimersByTimeAsync(7_000); });
        expect(button('Change password')!.disabled).toBe(true);
        await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
        expect(button('Change password')!.disabled).toBe(false);
        expect(box()).toBeNull();
        expect(await submit()).toBe(true);
      } finally { vi.useRealTimers(); }
    });
  }

  it('still asks when the answer comes after that', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const apps = deferred<unknown>();
      signedIn([key('busy')], []);
      answers['/api/me/ai-connections'] = () => apps.promise;
      await open();
      await act(async () => { await vi.advanceTimersByTimeAsync(8_500); });
      await act(async () => { apps.resolve({ ok: true, connections: [] }); });
      await flush();
      expect(ticked()).toBe('false');
      expect(await submit()).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it('reads both again when the dialog is opened again', async () => {
    signedIn([], [app('one')]);
    await open();
    await click('Cancel');
    signedIn([], []);
    await click('Change password');
    expect(box()).toBeNull();
  });
});
