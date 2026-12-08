import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

/**
 * Sign in, sign up, two-factor, verify, forgot and reset password: errors are
 * announced (role="alert"), notices are polite (role="status"), the field a
 * check failed on is marked invalid and points at the message, code inputs
 * have real labels and one-time-code autofill, and the show-password toggle
 * is a reachable, named toggle button.
 */

const navigate = vi.fn();
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => navigate };
});
vi.mock('@simplewebauthn/browser', () => ({ browserSupportsWebAuthn: () => false, startAuthentication: vi.fn(), startRegistration: vi.fn() }));
vi.mock('@/components/turnstile-widget', () => ({ TurnstileWidget: () => <div /> }));
vi.mock('@/components/public-nav', () => ({ PublicNav: () => <nav /> }));
vi.mock('@/components/already-signed-in-dialog', () => ({ AlreadySignedInDialog: () => null }));
vi.mock('@/hooks/use-session-probe', () => ({ useSessionAccount: () => null }));
const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  API_BASE: '',
  api: (...args: unknown[]) => apiMock(...args),
}));

import LoginPage from './login';
import SignUpPage from './sign-up';
import Login2faPage from './login-2fa';
import VerifyPage from './verify';
import ForgotPasswordPage from './forgot-password';
import ResetPasswordPage from './reset-password';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  vi.unstubAllGlobals();
  apiMock.mockReset();
  window.location.hash = '';
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function render(ui: ReactElement, path = '/') {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>);
    await Promise.resolve();
  });
}

const $ = <E extends Element = HTMLElement>(sel: string) => container!.querySelector<E>(sel as string) as E;

function type(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function submit() {
  await act(async () => {
    $<HTMLFormElement>('form').requestSubmit();
    await Promise.resolve();
    await Promise.resolve();
  });
}

/** The label text a control gets from <label for>. */
const labelOf = (input: HTMLInputElement) => input.labels?.[0]?.textContent ?? null;

function expectPointsAtAlert(input: Element) {
  const alert = $('[role="alert"]');
  expect(alert).not.toBeNull();
  expect(input.getAttribute('aria-invalid')).toBe('true');
  expect(input.getAttribute('aria-describedby')).toBe(alert.id);
}

describe('sign in', () => {
  it('announces a failed sign-in and ties both fields to the message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ ok: false, error: 'Wrong email or password' }, 401)));
    await render(<LoginPage />, '/login');
    const email = $<HTMLInputElement>('#email');
    const password = $<HTMLInputElement>('#password');
    expect(email.getAttribute('autocomplete')).toBe('email');
    expect(password.getAttribute('autocomplete')).toBe('current-password');
    expect(email.hasAttribute('aria-invalid')).toBe(false);
    type(email, 'a@b.co');
    type(password, 'nope');
    await submit();
    expect($('[role="alert"]').textContent).toBe('Wrong email or password');
    expectPointsAtAlert(email);
    expectPointsAtAlert(password);
  });

  it('shows the password-changed notice as a polite status', async () => {
    await render(<LoginPage />, '/login?reset=1');
    expect($('[role="status"]').textContent).toMatch(/password/i);
  });

  it('has a reachable, named show-password toggle that reports its state', async () => {
    await render(<LoginPage />, '/login');
    const toggle = $<HTMLButtonElement>('button[aria-controls="password"]');
    expect(toggle.getAttribute('tabindex')).toBeNull();
    expect(toggle.getAttribute('aria-label')).toBe('Show password');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    act(() => toggle.click());
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect($<HTMLInputElement>('#password').type).toBe('text');
  });
});

describe('sign up', () => {
  async function mountForm() {
    vi.stubGlobal('fetch', vi.fn(async () => json({ email_signup: true })));
    await render(<SignUpPage />, '/sign-up');
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  }

  it('fills name, email and a new password from the browser', async () => {
    await mountForm();
    expect($('#name').getAttribute('autocomplete')).toBe('name');
    expect($('#email').getAttribute('autocomplete')).toBe('email');
    expect($('#password').getAttribute('autocomplete')).toBe('new-password');
  });

  it('marks the terms checkbox invalid and announces why', async () => {
    await mountForm();
    type($('#name'), 'Jane');
    type($('#email'), 'a@b.co');
    type($('#password'), 'Correct-Horse-99');
    await submit();
    expect($('[role="alert"]').textContent).toMatch(/terms/i);
    expectPointsAtAlert($('[role="checkbox"]'));
    expect($('#email').hasAttribute('aria-invalid')).toBe(false);
  });
});

describe('two-factor sign-in', () => {
  it('labels the code box and asks for one-time-code autofill with a number pad', async () => {
    await render(<Login2faPage />, '/login/2fa');
    const code = $<HTMLInputElement>('input');
    expect(labelOf(code)).toBe('6-digit code');
    expect(code.getAttribute('autocomplete')).toBe('one-time-code');
    expect(code.getAttribute('inputmode')).toBe('numeric');
  });

  it('announces an empty code and ties the box to the message', async () => {
    await render(<Login2faPage />, '/login/2fa');
    const verify = [...container!.querySelectorAll('button')].find((b) => b.textContent === 'Verify')!;
    act(() => verify.click());
    expectPointsAtAlert($('input'));
  });

  it('associates the recovery-code label with its input', async () => {
    await render(<Login2faPage />, '/login/2fa');
    const toggle = [...container!.querySelectorAll('button')].find((b) => /recovery code/i.test(b.textContent ?? ''))!;
    act(() => toggle.click());
    expect(labelOf($('input'))).toBe('Recovery code');
  });
});

describe('verify email', () => {
  it('labels the code box, asks for one-time-code autofill and announces a short code', async () => {
    await render(<VerifyPage />, '/verify');
    const code = $<HTMLInputElement>('input');
    expect(labelOf(code)).toBe('6-digit code');
    expect(code.getAttribute('autocomplete')).toBe('one-time-code');
    expect(code.getAttribute('inputmode')).toBe('numeric');
    type(code, '12');
    await submit();
    expectPointsAtAlert(code);
  });
});

describe('forgot password', () => {
  it('announces a failure and the sent confirmation', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ ok: false, error: 'Too many requests' }, 429)));
    await render(<ForgotPasswordPage />, '/forgot-password');
    const email = $<HTMLInputElement>('#email');
    expect(email.getAttribute('autocomplete')).toBe('email');
    type(email, 'a@b.co');
    await submit();
    expectPointsAtAlert(email);

    vi.stubGlobal('fetch', vi.fn(async () => json({ ok: true })));
    await submit();
    expect($('[role="status"]')).not.toBeNull();
  });
});

describe('reset password', () => {
  it('marks the confirmation invalid when the two passwords differ', async () => {
    window.location.hash = '#token=tok';
    await render(<ResetPasswordPage />, '/reset-password');
    expect($('#new-password').getAttribute('autocomplete')).toBe('new-password');
    expect($('#confirm-password').getAttribute('autocomplete')).toBe('new-password');
    type($('#new-password'), 'Correct-Horse-99');
    type($('#confirm-password'), 'Correct-Horse-98');
    await submit();
    expectPointsAtAlert($('#confirm-password'));
    expect($('#new-password').hasAttribute('aria-invalid')).toBe(false);
    const toggle = $<HTMLButtonElement>('button[aria-pressed]');
    expect(toggle.getAttribute('tabindex')).toBeNull();
    expect(toggle.getAttribute('aria-label')).toBe('Show password');
  });
});
