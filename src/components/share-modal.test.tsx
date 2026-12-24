import { describe, it, expect, beforeAll, afterEach, beforeEach, vi } from 'vitest';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ShareTarget } from './share-modal';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { ShareModal, clearShareDefaultsCache, isExpiryLockedOnFree } = await import('./share-modal');
const { ApiError } = await import('@/api/client');
const { useWorkspace } = await import('@/stores/workspace');
const { useSession } = await import('@/stores/session');
const { MemoryRouter } = await import('react-router-dom');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  useWorkspace.setState({ activeId: 'ws_1' });
  clearShareDefaultsCache();
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  apiMock.mockReset();
});

async function render(defaultDays: number | null | undefined, workspaceId?: string) {
  apiMock.mockImplementation(async (path: string) => {
    if (path.endsWith('/settings')) {
      return { ok: true, settings: defaultDays === undefined ? null : { default_share_expiry_days: defaultDays } };
    }
    return { ok: true };
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<ShareModal open target={{ kind: 'file', fileIds: ['f1'] }} name="report.pdf" workspaceId={workspaceId} onClose={() => {}} />);
    await Promise.resolve();
    await Promise.resolve();
  });
}

// Contract 8 (2026-09-02 field report): the modal pre-fills its expiry from
// the workspace's default_share_expiry_days and falls back to 7 days.
describe('ShareModal default expiry', () => {
  it('pre-fills from the workspace default when it matches a preset', async () => {
    await render(30);
    expect(apiMock).toHaveBeenCalledWith('/api/workspaces/ws_1/settings');
    expect(document.body.textContent).toContain('30 days');
  });

  it('falls back to 7 days when the workspace has no default', async () => {
    await render(null);
    expect(document.body.textContent).toContain('7 days');
  });

  it('falls back to 7 days when the settings row is missing', async () => {
    await render(undefined);
    expect(document.body.textContent).toContain('7 days');
  });

  it('uses a custom date when the default is not one of the presets', async () => {
    await render(3);
    const input = document.body.querySelector('input[type="datetime-local"]') as HTMLInputElement | null;
    expect(input).not.toBeNull();
    const d = new Date(Date.now() + 3 * 86400 * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    expect(input!.value.startsWith(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`)).toBe(true);
  });
});

// Fix round 1, MINOR (h): the default belongs to the workspace the TARGET
// lives in, not to whatever workspace the sidebar happens to have active, and
// re-reading it on every open is a round trip per share.
describe('ShareModal settings read', () => {
  it('asks the target\'s workspace, not the active one', async () => {
    await render(30, 'ws_other');
    expect(apiMock).toHaveBeenCalledWith('/api/workspaces/ws_other/settings');
    expect(apiMock).not.toHaveBeenCalledWith('/api/workspaces/ws_1/settings');
  });

  it('reads the setting once per workspace instead of on every open', async () => {
    await render(30);
    const first = apiMock.mock.calls.filter(([p]) => String(p).endsWith('/settings')).length;
    expect(first).toBe(1);

    // Re-open the same modal: the memo answers, no second request.
    if (root) await act(async () => { root!.unmount(); });
    root = null;
    await render(30);
    const total = apiMock.mock.calls.filter(([p]) => String(p).endsWith('/settings')).length;
    expect(total).toBe(1);
    expect(document.body.textContent).toContain('30 days');
  });
});

/**
 * "Never" has to be sent EXPLICITLY. The API applies the workspace's
 * `default_share_expiry_days` only when the payload names no expiry at all
 * (`hasExplicitExpiry` in apps/api/src/lib/share/create.ts), so omitting the
 * field for "Never" made the workspace default win - a link the user set to
 * never expire dying after N days, caused by the default-expiry feature
 * itself. `expires_in_days: 0` is the API's own spelling of "never"
 * (apps/api/src/lib/share/expiry.ts).
 */
describe('ShareModal "Never"', () => {
  const bodyOf = (path: string) => {
    const call = apiMock.mock.calls.find(([p, init]) => String(p).includes(path) && (init as RequestInit | undefined)?.method === 'POST');
    expect(call, `POST to ${path}`).toBeTruthy();
    return JSON.parse((call![1] as RequestInit).body as string) as Record<string, unknown>;
  };

  async function pickNever() {
    const trigger = [...document.body.querySelectorAll('button')].find((b) => b.getAttribute('role') === 'combobox')!;
    expect(trigger, 'expiry select').toBeTruthy();
    await act(async () => { trigger.click(); await Promise.resolve(); });
    const option = [...document.body.querySelectorAll('[role="option"]')].find((o) => o.textContent?.trim() === 'Never')!;
    expect(option, 'Never option').toBeTruthy();
    // A bare click() opens nothing here: base-ui commits the choice on the
    // pointer sequence, so the test has to send the one a real click sends.
    await act(async () => {
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
        option.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
      }
      await Promise.resolve();
    });
    expect([...document.body.querySelectorAll('button')]
      .find((b) => b.getAttribute('role') === 'combobox')?.textContent).toContain('Never');
  }

  async function submit() {
    const button = [...document.body.querySelectorAll('button')]
      .find((b) => ['Send', 'Generate link'].includes(b.textContent?.trim() ?? ''))!;
    expect(button, 'submit button').toBeTruthy();
    await act(async () => { button.click(); await Promise.resolve(); await Promise.resolve(); });
  }

  it('sends expires_in_days: 0 for a link, even when the workspace sets a default', async () => {
    // A workspace default of 30 days is exactly the case that used to override
    // the user's choice.
    await render(30);
    const byLink = [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'By link')!;
    await act(async () => { byLink.click(); await Promise.resolve(); });

    await pickNever();
    await submit();

    const body = bodyOf('/api/files/f1/share');
    expect(body.expires_in_days).toBe(0);
    expect(body).not.toHaveProperty('expires_at');
  });

  it('sends expires_in_days: 0 for a share by email too', async () => {
    await render(30);
    const input = document.body.querySelector('input[type="email"], input[placeholder*="mail" i]') as HTMLInputElement;
    expect(input, 'email input').toBeTruthy();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(input, 'someone@example.com');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await Promise.resolve();
    });

    await pickNever();
    await submit();

    const body = bodyOf('/api/files/f1/share-email');
    expect(body.expires_in_days).toBe(0);
    expect(body).not.toHaveProperty('expires_at');
  });

  it('still sends an absolute expiry for a dated choice', async () => {
    await render(null);
    const byLink = [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'By link')!;
    await act(async () => { byLink.click(); await Promise.resolve(); });

    await submit(); // the 7-day fallback is already selected

    const body = bodyOf('/api/files/f1/share');
    expect(typeof body.expires_at).toBe('number');
    expect(body).not.toHaveProperty('expires_in_days');
  });
});

/**
 * View-only links.
 *
 * lib/share/create.ts has accepted `lock_mode` since migration 0019, validates
 * it, and the CLI has always sent it as `--lock`. This dialog never sent the
 * field, so the only way to create a view-only link was from a terminal.
 */
/**
 * "Remove photo metadata" (migration 0183). The box sends `strip_metadata:
 * true`; untouched, the field is absent so an ordinary link is byte-for-byte
 * what it was before the option existed.
 */
describe('ShareModal remove photo metadata', () => {
  const bodyOf = (path: string) => {
    const call = apiMock.mock.calls.find(([p, init]) => String(p).includes(path) && (init as RequestInit | undefined)?.method === 'POST');
    expect(call, `POST to ${path}`).toBeTruthy();
    return JSON.parse((call![1] as RequestInit).body as string) as Record<string, unknown>;
  };

  async function openAdvanced() {
    const toggle = [...document.body.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Advanced options')!;
    await act(async () => { toggle.click(); await Promise.resolve(); });
  }

  async function submit() {
    const button = [...document.body.querySelectorAll('button')]
      .find((b) => ['Send', 'Generate link'].includes(b.textContent?.trim() ?? ''))!;
    await act(async () => { button.click(); await Promise.resolve(); await Promise.resolve(); });
  }

  async function tickStrip() {
    const box = document.body.querySelector('[data-testid="share-strip-metadata"]') as HTMLInputElement;
    expect(box, 'strip-metadata checkbox').toBeTruthy();
    await act(async () => { box.click(); await Promise.resolve(); });
  }

  it('sends strip_metadata: true on a link when the box is ticked', async () => {
    await render(7);
    const byLink = [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'By link')!;
    await act(async () => { byLink.click(); await Promise.resolve(); });
    await openAdvanced();
    await tickStrip();
    await submit();
    expect(bodyOf('/api/files/f1/share').strip_metadata).toBe(true);
  });

  it('sends no strip_metadata when the box is untouched', async () => {
    await render(7);
    const byLink = [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'By link')!;
    await act(async () => { byLink.click(); await Promise.resolve(); });
    await openAdvanced();
    await submit();
    expect(bodyOf('/api/files/f1/share')).not.toHaveProperty('strip_metadata');
  });

  it('carries the option on a share by email too', async () => {
    await render(7);
    const input = document.body.querySelector('input[type="email"], input[placeholder*="mail" i]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(input, 'someone@example.com');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await Promise.resolve();
    });
    await openAdvanced();
    await tickStrip();
    await submit();
    expect(bodyOf('/api/files/f1/share-email').strip_metadata).toBe(true);
  });
});

describe('ShareModal view-only', () => {
  const bodyOf = (path: string) => {
    const call = apiMock.mock.calls.find(([p, init]) => String(p).includes(path) && (init as RequestInit | undefined)?.method === 'POST');
    expect(call, `POST to ${path}`).toBeTruthy();
    return JSON.parse((call![1] as RequestInit).body as string) as Record<string, unknown>;
  };

  async function openAdvanced() {
    const toggle = [...document.body.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Advanced options')!;
    expect(toggle, 'advanced toggle').toBeTruthy();
    await act(async () => { toggle.click(); await Promise.resolve(); });
  }

  async function submit() {
    const button = [...document.body.querySelectorAll('button')]
      .find((b) => ['Send', 'Generate link'].includes(b.textContent?.trim() ?? ''))!;
    await act(async () => { button.click(); await Promise.resolve(); await Promise.resolve(); });
  }

  async function tickViewOnly() {
    const box = document.body.querySelector('[data-testid="share-view-only"]') as HTMLInputElement;
    expect(box, 'view-only checkbox').toBeTruthy();
    await act(async () => { box.click(); await Promise.resolve(); });
    return box;
  }

  it('sends lock_mode: view_only on a link when the box is ticked', async () => {
    await render(7);
    const byLink = [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'By link')!;
    await act(async () => { byLink.click(); await Promise.resolve(); });
    await openAdvanced();
    await tickViewOnly();
    await submit();
    expect(bodyOf('/api/files/f1/share').lock_mode).toBe('view_only');
  });

  it('sends no lock_mode when the box is untouched, so ordinary links are unchanged', async () => {
    await render(7);
    const byLink = [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'By link')!;
    await act(async () => { byLink.click(); await Promise.resolve(); });
    await openAdvanced();
    await submit();
    expect(bodyOf('/api/files/f1/share')).not.toHaveProperty('lock_mode');
  });

  it('carries the lock on a share by email too', async () => {
    await render(7);
    const input = document.body.querySelector('input[type="email"], input[placeholder*="mail" i]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(input, 'someone@example.com');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await Promise.resolve();
    });
    await openAdvanced();
    await tickViewOnly();
    await submit();
    expect(bodyOf('/api/files/f1/share-email').lock_mode).toBe('view_only');
  });
});

/**
 * The download cap (migration 0143). `download_count` has been counted since
 * 0001 and never limited, so a link could be forwarded and re-downloaded
 * indefinitely.
 */
describe('ShareModal download limit', () => {
  const bodyOf = (path: string) => {
    const call = apiMock.mock.calls.find(([p, init]) => String(p).includes(path) && (init as RequestInit | undefined)?.method === 'POST');
    expect(call, `POST to ${path}`).toBeTruthy();
    return JSON.parse((call![1] as RequestInit).body as string) as Record<string, unknown>;
  };

  async function openLinkTabAdvanced() {
    const byLink = [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'By link')!;
    await act(async () => { byLink.click(); await Promise.resolve(); });
    const toggle = [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Advanced options')!;
    await act(async () => { toggle.click(); await Promise.resolve(); });
  }

  async function setCap(value: string) {
    const input = document.body.querySelector('[data-testid="share-max-downloads"]') as HTMLInputElement;
    expect(input, 'download limit input').toBeTruthy();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    });
  }

  async function submit() {
    const button = [...document.body.querySelectorAll('button')]
      .find((b) => ['Send', 'Generate link'].includes(b.textContent?.trim() ?? ''))!;
    await act(async () => { button.click(); await Promise.resolve(); await Promise.resolve(); });
  }

  it('sends max_downloads when a limit is typed', async () => {
    await render(7);
    await openLinkTabAdvanced();
    await setCap('5');
    await submit();
    expect(bodyOf('/api/files/f1/share').max_downloads).toBe(5);
  });

  it('sends no max_downloads when the field is left blank, meaning unlimited', async () => {
    await render(7);
    await openLinkTabAdvanced();
    await submit();
    expect(bodyOf('/api/files/f1/share')).not.toHaveProperty('max_downloads');
  });

  // A number input still lets "0" and whitespace through, and the API refuses
  // 0 outright - better to say so before the round trip.
  it('refuses 0 rather than sending a link nobody can use', async () => {
    await render(7);
    await openLinkTabAdvanced();
    await setCap('0');
    await submit();
    const posted = apiMock.mock.calls.some(([p, init]) => String(p).includes('/share') && (init as RequestInit | undefined)?.method === 'POST');
    expect(posted).toBe(false);
    expect(document.body.textContent).toContain('at least 1');
  });
});

/**
 * What was typed is used or refused, never left out: a share without it is
 * more open, or reaches fewer people, than the one that was asked for.
 */
describe('ShareModal input it cannot use', () => {
  const posts = () => apiMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST');
  const sent = () => {
    expect(posts()).toHaveLength(1);
    return JSON.parse((posts()[0][1] as RequestInit).body as string) as Record<string, unknown>;
  };
  const button = (label: string) => {
    const el = [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
    expect(el, label).toBeTruthy();
    return el!;
  };
  const press = (label: string) => act(async () => { button(label).click(); await Promise.resolve(); await Promise.resolve(); });
  const type = (el: HTMLInputElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const key = (el: HTMLElement, k: string) => act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });
  const leave = (el: HTMLElement) => act(async () => { el.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
  /**
   * A paste as the browser does it: the event, then the text put in the field
   * (line breaks as spaces) and an input event that says so. "unseen" is one
   * whose event an add-on keeps from the page: the input event names the text
   * too, but not in every browser, so only there.
   */
  const paste = async (el: HTMLInputElement, text: string, where: 'end' | 'start' | 'over' = 'end', how: 'paste' | 'drop' | 'unseen' = 'paste') => {
    if (how !== 'unseen') {
      const e = new Event(how, { bubbles: true, cancelable: true });
      Object.defineProperty(e, how === 'drop' ? 'dataTransfer' : 'clipboardData', { value: { getData: () => text } });
      await act(async () => { el.dispatchEvent(e); });
      if (e.defaultPrevented) return;
    }
    await act(async () => {
      const had = where === 'over' ? '' : el.value;
      const value = (where === 'start' ? text + had : had + text).replace(/\n/g, ' ').trim();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: how === 'drop' ? 'insertFromDrop' : 'insertFromPaste', data: how === 'unseen' ? text : null }));
    });
  };
  const emailField = () => document.body.querySelector<HTMLInputElement>('input[type="email"]')!;
  const passwordField = () => document.body.querySelector<HTMLInputElement>('input[type="password"]')!;
  const limitField = () => document.body.querySelector<HTMLInputElement>('[data-testid="share-max-downloads"]')!;
  const people = () => [...document.body.querySelectorAll('bdi')].map((b) => b.textContent);
  const alert = () => document.body.querySelector('[role="alert"]')?.textContent;
  const isNoAddress = (text: string) => `"${text}" is not a valid email address`;

  it('makes no link with only spaces typed as the password', async () => {
    await render(7);
    await press('By link');
    await press('Advanced options');
    await type(passwordField(), '    ');
    await press('Generate link');
    expect(posts()).toHaveLength(0);
    expect(alert()).toBe('Password must be at least 8 characters');
  });

  it('mails no link with only spaces typed as the password', async () => {
    await render(7);
    await type(emailField(), 'ada@example.com');
    await key(emailField(), 'Enter');
    await press('Advanced options');
    await type(passwordField(), '    ');
    await press('Send');
    expect(posts()).toHaveLength(0);
    expect(alert()).toBe('Password must be at least 8 characters');
  });

  // A number field hands over "" for text that is not a number, which reads
  // like "no limit"; the browser says so only through `validity.badInput`.
  it('makes no link when the download limit holds something that is not a number', async () => {
    await render(7);
    await press('By link');
    await press('Advanced options');
    Object.defineProperty(limitField(), 'validity', { configurable: true, value: { badInput: true, valid: false } });
    await press('Generate link');
    expect(posts()).toHaveLength(0);
    expect(alert()).toBe('Download limit must be a whole number of at least 1.');
  });

  it('keeps an address it cannot use in the field and says so', async () => {
    await render(7);
    await type(emailField(), 'ada@example');
    await key(emailField(), 'Enter');
    expect(emailField().value).toBe('ada@example');
    expect(people()).toEqual([]);
    expect(alert()).toBe(isNoAddress('ada@example'));
  });

  it('does not send to the others while one address is mistyped, and sends to all once it is right', async () => {
    await render(7);
    await type(emailField(), 'ada@example.com');
    await key(emailField(), 'Enter');
    await type(emailField(), 'grace@example');
    await leave(emailField());
    button('Send').focus();
    await press('Send');
    expect(posts()).toHaveLength(0);
    expect(alert()).toBe(isNoAddress('grace@example'));
    expect(emailField().value).toBe('grace@example');
    expect(document.activeElement).toBe(emailField());

    await type(emailField(), 'grace@example.com');
    await key(emailField(), 'Enter');
    expect(alert()).toBeUndefined();
    await press('Send');
    expect(sent().emails).toEqual(['ada@example.com', 'grace@example.com']);
  });

  it('sends to an address that is still in the field', async () => {
    await render(7);
    await type(emailField(), 'Ada@Example.com');
    await press('Send');
    expect(sent().emails).toEqual(['ada@example.com']);
  });

  it('adds every address of a pasted list, once each, and keeps what is not one', async () => {
    await render(7);
    await paste(emailField(), 'ada@example.com; Grace@example.com, ada@example.com joan@example');
    expect(people()).toEqual(['ada@example.com', 'grace@example.com']);
    expect(emailField().value).toBe('joan@example');
    await press('Send');
    expect(posts()).toHaveLength(0);
  });

  it('adds a single pasted address at once', async () => {
    await render(7);
    await paste(emailField(), 'ada@example.com');
    expect(people()).toEqual(['ada@example.com']);
    expect(emailField().value).toBe('');
  });

  it('adds a pasted column of addresses', async () => {
    await render(7);
    await paste(emailField(), 'ada@example.com\ngrace@example.com\n');
    expect(people()).toEqual(['ada@example.com', 'grace@example.com']);
    expect(emailField().value).toBe('');
  });

  // People paste what they have: rows of a sheet, a list, a line of a letter.
  it.each([
    ['two columns of a sheet', 'Ada Lovelace\tada@example.com\nGrace Hopper\tgrace@example.com'],
    ['contacts from a mail app', 'Ada Lovelace <Ada@example.com>, grace@example.com <grace@example.com>'],
    ['contacts with the last name first', '"Lovelace, Ada" <ada@example.com>; "Hopper, Grace" <grace@example.com>'],
    ['a list with bullets', '\u2022 ada@example.com\n\u2022 grace@example.com'],
    ['a list with dashes', '- ada@example.com\n- grace@example.com'],
    ['a numbered list', '1. ada@example.com\n2) grace@example.com'],
    ['a sentence', 'ada@example.com and grace@example.com.'],
    ['names with the address in brackets', 'Ada (ada@example.com), Grace (grace@example.com)'],
    ['addresses in quotes', "'ada@example.com' <ada@example.com>; 'grace@example.com'"],
    ['addresses with their link', 'ada@example.com<mailto:ada@example.com> mailto:grace@example.com'],
    ['a list with glued dashes', '-ada@example.com\n\u2013grace@example.com'],
    ['a list with little pictures', '\u2709\ufe0fada@example.com \ud83d\udce7grace@example.com'],
    ['bold text', '*ada@example.com* **grace@example.com**'],
    ['a table drawn with lines', '| Ada | ada@example.com |\n|Grace|grace@example.com|'],
    ['fields with a label', 'Email:ada@example.com SMTP:grace@example.com'],
    ['addresses with a note behind them', 'ada@example.com(work), grace@example.com[home]\u2026'],
    ['names with an at sign', 'Ada @ Work <ada@example.com>, "Grace @ Home" <grace@example.com>'],
    ['a contact card that brings hidden marks', '\u202aada@example.com\u202c; \ufeffgrace@\u200bexample.com'],
    ['a Chinese list', '\u90ae\u7bb1\uff1aada@example.com\uff0c\u5f20\u4e09\uff08grace@example.com\uff09\u3002'],
    ['a Japanese list', '\u30fbada@example.com\u3001\n\u30fbgrace@example.com'],
    ['an address with the wide at sign', 'ada@example.com\u3001\u82b1\u5b50 grace\uff20example.com'],
    ['a list with numbers in circles', '\u2460ada@example.com \u2461grace@example.com'],
    ['an Arabic list', '\u0622\u062f\u0627 \u200eada@example.com\u200e\u060c \u063a\u0631\u064a\u0633 grace@example.com\u061b'],
    ['a Hebrew sentence', '\u05e2\u05d3\u05d4 \u2066ada@example.com\u2069 \u05d5\u05d2\u05dd \u200fgrace@example.com\u200f.'],
    ['addresses with a slash between them', 'ada@example.com/ /grace@example.com'],
    ['a list with wide numbers', '\uff11\uff0eada@example.com 2\uff0egrace@example.com'],
    ['addresses in curved quotes', '\u2018ada@example.com\u2019; \u201cgrace@example.com\u201d'],
    ['a sentence with a genitive', 'ada@example.com\u2019s sister is grace@example.com!'],
    ['signatures with a name on another service', 'Ada Lovelace\nada@example.com\n@adalovelace\n\nGrace\ngrace@example.com | @grace@mastodon.example'],
    ['signatures with a link to a profile', 'ada@example.com\nhttps://www.youtube.com/@ada.lovelace\ngrace@example.com\ntiktok.com/@grace.hopper'],
    ['names on another service before them', '@ada ada@example.com, @grace: grace@example.com'],
  ])('sends to every address in %s, whatever else was pasted with them', async (_what, text) => {
    await render(7);
    await paste(emailField(), text);
    expect(people()).toEqual(['ada@example.com', 'grace@example.com']);
    expect(emailField().value).toBe('');
    await press('Send');
    expect(sent().emails).toEqual(['ada@example.com', 'grace@example.com']);
  });

  it('treats a list dropped on the field like a pasted one', async () => {
    await render(7);
    await paste(emailField(), 'Ada Lovelace <ada@example.com>', 'end', 'drop');
    expect(people()).toEqual(['ada@example.com']);
    expect(emailField().value).toBe('');
    await type(emailField(), 'Joan');
    await paste(emailField(), 'grace@example.com', 'end', 'drop');
    expect(people()).toEqual(['ada@example.com', 'grace@example.com']);
    expect(emailField().value).toBe('Joan');
  });

  // Glued together, two pieces of text are the address of somebody else.
  it.each([
    ['behind a name', 'Ada', 'end'],
    ['in front of a name', 'Ada', 'start'],
    ['behind a mistyped address', 'ada@example', 'end'],
    ['in front of a mistyped address', 'ada@example', 'start'],
    ['behind a name on another service', '@adalovelace', 'end'],
    ['behind the first half of an address', 'ada@', 'end'],
  ] as const)('never runs an address together that is pasted %s', async (_what, had, where) => {
    await render(7);
    await type(emailField(), had);
    await paste(emailField(), 'grace@example.com', where);
    expect(people()).toEqual(['grace@example.com']);
    expect(emailField().value).toBe(had);
    await press('Send');
    expect(posts()).toHaveLength(0);
    expect(alert()).toBe(isNoAddress(had));
  });

  it('never runs a pasted name together with the address that is pasted next', async () => {
    await render(7);
    await paste(emailField(), 'Ada Lovelace');
    await paste(emailField(), 'ada.lovelace@example.com');
    expect(people()).toEqual(['ada.lovelace@example.com']);
    expect(emailField().value).toBe('Ada Lovelace');
  });

  it('never runs what is left of one paste together with the next', async () => {
    await render(7);
    await paste(emailField(), 'Ada\tada@example.com\nJoan\tjoan@example');
    expect(emailField().value).toBe('joan@example');
    await paste(emailField(), 'Grace\tgrace@example.com');
    expect(people()).toEqual(['ada@example.com', 'grace@example.com']);
    expect(emailField().value).toBe('joan@example');
  });

  it('never runs two addresses together when the page is not told of the paste', async () => {
    await render(7);
    await type(emailField(), 'Ada');
    await paste(emailField(), 'grace@example.com', 'end', 'unseen');
    expect(people()).toEqual(['grace@example.com']);
    expect(emailField().value).toBe('Ada');
    await paste(emailField(), 'joan@example.com ', 'start', 'unseen');
    expect(people()).toEqual(['grace@example.com', 'joan@example.com']);
    expect(emailField().value).toBe('Ada');
    // The field alone would not tell which "Ada" was there before.
    await paste(emailField(), 'Ada@example.com', 'start', 'unseen');
    expect(people()).toEqual(['grace@example.com', 'joan@example.com', 'ada@example.com']);
    expect(emailField().value).toBe('Ada');
    await paste(emailField(), 'Ada Lovelace <ada.lovelace@example.com>', 'over', 'unseen');
    expect(people()).toEqual(['grace@example.com', 'joan@example.com', 'ada@example.com', 'ada.lovelace@example.com']);
    expect(emailField().value).toBe('');
  });

  it('keeps only the mistyped address of a pasted sheet, and sends to all once it is right', async () => {
    await render(7);
    await paste(emailField(), 'Ada Lovelace\tada@example.com\nJoan Clarke\tjoan@example\nGrace Hopper\tgrace@example.com');
    expect(people()).toEqual(['ada@example.com', 'grace@example.com']);
    expect(emailField().value).toBe('joan@example');
    await press('Send');
    expect(posts()).toHaveLength(0);
    expect(alert()).toBe(isNoAddress('joan@example'));
    await type(emailField(), 'joan@example.com');
    await press('Send');
    expect(sent().emails).toEqual(['ada@example.com', 'grace@example.com', 'joan@example.com']);
  });

  it('keeps an address that was written with spaces, beside the ones it took', async () => {
    await render(7);
    await paste(emailField(), 'Ada <ada@example.com>, Grace grace @ example.com');
    expect(people()).toEqual(['ada@example.com']);
    expect(emailField().value).toBe('grace @ example.com');
    await press('Send');
    expect(posts()).toHaveLength(0);
    expect(alert()).toBe(isNoAddress('grace @ example.com'));
  });

  it.each([
    ['nothing behind the at sign', 'joan@'],
    ['nothing before the at sign', '@example.com'],
    ['two at signs', 'joan@@example.com'],
    ['two addresses run together', 'joan@example.com/grace@example.com'],
    ['several people before one domain', '{joan,grace}@example.com', '@example.com'],
    ['a place behind a lone at sign', 'CTO @ Example.io'],
  ])('keeps a pasted word with %s, and names it', async (_what, word, left = word) => {
    await render(7);
    await paste(emailField(), `Ada ada@example.com, Joan ${word}`);
    expect(people()).toEqual(['ada@example.com']);
    expect(emailField().value).toBe(left);
    await press('Send');
    expect(posts()).toHaveLength(0);
    expect(alert()).toBe(isNoAddress(left));
  });

  it.each([
    ['signs', '_ada.l+news-1@mail.example.com'],
    ['a hyphen that does not break', 'ada\u2011maria@example.com', 'ada-maria@example.com'],
    ['the escapes of a text program', 'ada\\_maria\\-jo@example.com', 'ada_maria-jo@example.com'],
    // The field turns a typed one into the same: a private link compares letter by letter.
    ['letters of another language in its domain', 'info@b\u00fccher.example.com', 'info@xn--bcher-kva.example.com'],
    ['a middle dot in its domain', 'info@col\u00b7legi.cat', 'info@xn--collegi-xma.cat'],
  ])('takes a pasted address with %s', async (_what, pasted, address = pasted) => {
    await render(7);
    await paste(emailField(), `Ada <${pasted}>`);
    expect(people()).toEqual([address]);
    expect(emailField().value).toBe('');
  });

  // Cut at such a sign, what is left is an address too: the one of somebody
  // else. Left whole it is refused, and nobody gets the wrong mail.
  it.each([
    ['a curved apostrophe', 'pat.o\u2019brien@example.com'],
    ['an accent as the apostrophe', 'pat.o\u00b4brien@example.com'],
    ['a dash as the hyphen', 'ada\u2013maria@example.com'],
    ['a long dash', 'ada\u2014maria@example.com'],
    ['a bar as the hyphen', 'ada\u2015maria@example.com'],
    ['a bullet as the hyphen', 'ada\u2043maria@example.com'],
    ['a heavy minus', 'ada\u2796maria@example.com'],
    ['a hyphen that is seen only at the end of a line', 'ada\u00admaria@example.com'],
    ['a tie below', 'ada\u203fmaria@example.com'],
    ['a wide hyphen', 'ada\uff0dmaria@example.com'],
    ['a wide low line', 'ada\uff3fmaria@example.com'],
    ['a wide full stop', 'ada\uff0emaria@example.com'],
    ['a Chinese full stop', 'ada\u3002maria@example.com'],
    ['a hyphen at the end of the line', 'ada@physics.uni-'],
    ['a low line on both sides', '_ada@example.com_'],
    ['its end cut off', 'ada@example.co\u2026'],
    ['its end cut off with dots', 'ada@example.co...'],
    ['its beginning cut off', '\u2026maria@example.com'],
    ['its beginning hidden', '***maria@example.com'],
    ['a name tied on', 'Ada\u2014ada@example.com'],
    ['a name before it and only an unseen mark between', 'Ada\u200bada@example.com'],
    ['a number before it and only an unseen mark between', '1.\u200fada@example.com'],
  ])('does not cut a pasted address with %s, and sends nothing', async (_what, address) => {
    await render(7);
    await paste(emailField(), `Joan joan@example.com, ${address}`);
    expect(people()).toEqual(['joan@example.com']);
    expect(emailField().value).toBe(address);
    // A click on Send leaves the field first.
    await leave(emailField());
    await press('Send');
    expect(posts()).toHaveLength(0);
    expect(alert()?.toLowerCase()).toBe(isNoAddress(address).toLowerCase());
  });

  it('takes a pasted link to a profile for no address', async () => {
    await render(7);
    await paste(emailField(), 'https://www.youtube.com/@ada.lovelace');
    expect(people()).toEqual([]);
    expect(emailField().value).toBe('https://www.youtube.com/@ada.lovelace');
    await leave(emailField());
    await press('Send');
    expect(posts()).toHaveLength(0);
    expect(alert()).toBe(isNoAddress('https://www.youtube.com/@ada.lovelace'));
  });

  it('leaves pasted text that has no address in it as it is, without the marks nobody can see', async () => {
    await render(7);
    await paste(emailField(), '\u202aLovelace, Ada (London)\u202c');
    expect(people()).toEqual([]);
    expect(emailField().value).toBe('Lovelace, Ada (London)');
  });

  it('keeps pasted text that has no address in it', async () => {
    await render(7);
    await paste(emailField(), 'Ada Lovelace');
    expect(people()).toEqual([]);
    expect(emailField().value).toBe('Ada Lovelace');
    await press('Send');
    expect(posts()).toHaveLength(0);
    expect(alert()).toBe(isNoAddress('Ada Lovelace'));
  });

  it('names only the beginning of a long text that has no address in it', async () => {
    await render(7);
    await paste(emailField(), 'dear all '.repeat(500));
    await press('Send');
    expect(posts()).toHaveLength(0);
    expect(alert()).toMatch(/^"dear all dear all [a-z ]{40,80}\u2026" is not a valid email address$/);
  });

  it('keeps a word that was typed before the paste', async () => {
    await render(7);
    await type(emailField(), 'joan');
    await paste(emailField(), 'Ada <ada@example.com> ', 'start');
    expect(people()).toEqual(['ada@example.com']);
    expect(emailField().value).toBe('joan');
    await press('Send');
    expect(posts()).toHaveLength(0);
  });

  it('keeps an apostrophe that belongs to the address', async () => {
    await render(7);
    await paste(emailField(), "Pat O'Brien <pat.o'brien@example.com>");
    expect(people()).toEqual(["pat.o'brien@example.com"]);
    expect(emailField().value).toBe('');
  });

  it('replaces a mistyped address when the right one is pasted over it', async () => {
    await render(7);
    await type(emailField(), 'ada@exmaple.com');
    await paste(emailField(), 'ada@example.com', 'over');
    expect(people()).toEqual(['ada@example.com']);
    expect(emailField().value).toBe('');
  });

  it('does not bring back a word that was pasted over', async () => {
    await render(7);
    await type(emailField(), 'Ada');
    await paste(emailField(), 'Ada Lovelace <ada@example.com>', 'over');
    expect(people()).toEqual(['ada@example.com']);
    expect(emailField().value).toBe('');
    await press('Send');
    expect(sent().emails).toEqual(['ada@example.com']);
  });

  it.each([
    ['ada.maria', '@example.com', 'end'],
    ['ada.maria@', 'example.com', 'end'],
    ['ada.maria@example', '.com', 'end'],
    ['ada', '.maria@example.com', 'end'],
    ['@example.com', 'ada.maria', 'start'],
    ['example.com', 'ada.maria@', 'start'],
  ] as const)('puts the two halves of an address together: typed "%s", pasted "%s"', async (typed, pasted, where) => {
    await render(7);
    await type(emailField(), typed);
    await paste(emailField(), pasted, where);
    await leave(emailField());
    expect(people()).toEqual(['ada.maria@example.com']);
    expect(emailField().value).toBe('');
  });

  describe('says so at the field', () => {
    const dateField = () => document.body.querySelector<HTMLInputElement>('input[type="datetime-local"]')!;
    const advanced = () => button('Advanced options');
    const isOpen = () => advanced().getAttribute('aria-expanded') === 'true';
    const shown = (el: Element | null) => !!el && el.closest('[hidden]') === null;
    /** What a screen reader reads out with the field. */
    const describedBy = (el: Element) => (el.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean)
      .map((id) => document.getElementById(id)?.textContent);
    /** The browser cannot read what is in the limit field: it hands over "" and says so on the element. */
    const unreadable = () => Object.defineProperty(limitField(), 'validity', { configurable: true, value: { badInput: true, valid: false } });
    const expectRefused = (el: HTMLInputElement, message: string) => {
      expect(posts()).toHaveLength(0);
      expect(alert()).toBe(message);
      expect(shown(el)).toBe(true);
      expect(document.activeElement).toBe(el);
      expect(el.getAttribute('aria-invalid')).toBe('true');
      expect(describedBy(el)).toContain(message);
    };
    const PASSWORD = 'Password must be at least 8 characters';
    const LIMIT = 'Download limit must be a whole number of at least 1.';

    it.each([['only spaces', '    '], ['a short one', 'short']])('opens the options for a password of %s', async (_what, value) => {
      await render(7);
      await press('By link');
      await press('Advanced options');
      await type(passwordField(), value);
      await press('Advanced options');
      expect(isOpen()).toBe(false);
      await press('Generate link');
      expect(isOpen()).toBe(true);
      expectRefused(passwordField(), PASSWORD);
      expect(passwordField().value).toBe(value);
    });

    it('opens the options for a download limit the browser cannot read', async () => {
      await render(7);
      await press('By link');
      await press('Advanced options');
      unreadable();
      await press('Advanced options');
      await press('Generate link');
      expect(isOpen()).toBe(true);
      expectRefused(limitField(), LIMIT);
      // What the field says about itself is still read out, before the refusal.
      expect(describedBy(limitField())).toHaveLength(2);
    });

    it('mails no link either with an unreadable download limit in the closed options', async () => {
      await render(7);
      await type(emailField(), 'ada@example.com');
      await press('Advanced options');
      unreadable();
      await press('Advanced options');
      await press('Send');
      expectRefused(limitField(), LIMIT);
    });

    it('opens the options for a download limit of 0', async () => {
      await render(7);
      await press('By link');
      await press('Advanced options');
      await type(limitField(), '0');
      await press('Advanced options');
      await press('Generate link');
      expect(isOpen()).toBe(true);
      expectRefused(limitField(), LIMIT);
    });

    it('goes back to the field each time the button is pressed', async () => {
      await render(7);
      await press('By link');
      await press('Advanced options');
      await type(passwordField(), 'short');
      await press('Generate link');
      button('Generate link').focus();
      await press('Generate link');
      expectRefused(passwordField(), PASSWORD);
    });

    it('names the recipients field', async () => {
      await render(7);
      await type(emailField(), 'ada@example');
      await press('Send');
      expectRefused(emailField(), isNoAddress('ada@example'));
    });

    it('names the recipients field when it is empty, or an address was refused on Enter', async () => {
      await render(7);
      await press('Send');
      expectRefused(emailField(), 'Add at least one email address.');
      await type(emailField(), 'ada@example');
      expect(alert()).toBeUndefined();
      await key(emailField(), 'Enter');
      expectRefused(emailField(), isNoAddress('ada@example'));
    });

    // The server refuses the whole share for it, without saying which one it is.
    it('names an address in the list that no mail gets to', async () => {
      await render(7);
      await type(emailField(), 'ada@example.com');
      await key(emailField(), 'Enter');
      await type(emailField(), 'grace@example..com');
      await key(emailField(), 'Enter');
      expect(people()).toEqual(['ada@example.com', 'grace@example..com']);
      await press('Send');
      expectRefused(emailField(), isNoAddress('grace@example..com'));
      await act(async () => { document.body.querySelector<HTMLButtonElement>('[aria-label="Remove grace@example..com"]')!.click(); });
      expect(alert()).toBeUndefined();
      await press('Send');
      expect(sent().emails).toEqual(['ada@example.com']);
    });

    it('names the expiry date', async () => {
      await render(3);
      await press('By link');
      await type(dateField(), '');
      await press('Generate link');
      expectRefused(dateField(), 'Pick a valid expiry date.');
    });

    it('takes the refusal back when its field changes, and only then', async () => {
      await render(7);
      await press('By link');
      await press('Advanced options');
      await type(passwordField(), 'short');
      await press('Generate link');
      await type(limitField(), '5');
      expect(alert()).toBe(PASSWORD);
      await type(passwordField(), 'long enough');
      expect(alert()).toBeUndefined();
      expect(passwordField().hasAttribute('aria-invalid')).toBe(false);
      expect(passwordField().hasAttribute('aria-describedby')).toBe(false);
      await press('Generate link');
      expect(sent()).toMatchObject({ password: 'long enough', max_downloads: 5 });
    });

    // Emptied, an unreadable limit reads "" before and after: no change event.
    it('takes the refusal of an unreadable limit back when it is typed over', async () => {
      await render(7);
      await press('By link');
      await press('Advanced options');
      unreadable();
      await press('Generate link');
      Object.defineProperty(limitField(), 'validity', { configurable: true, value: { badInput: false, valid: true } });
      await act(async () => { limitField().dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' })); });
      expect(alert()).toBeUndefined();
      await press('Generate link');
      expect(sent()).not.toHaveProperty('max_downloads');
    });

    it('marks no field for what the server refuses, and leaves the focus alone', async () => {
      await render(7);
      await press('By link');
      const answer = apiMock.getMockImplementation()!;
      apiMock.mockImplementation(async (path: string, init?: RequestInit) => {
        if (init?.method === 'POST') throw new ApiError(403, '{"error":"This file is fully locked and cannot be shared"}');
        return answer(path, init);
      });
      button('Generate link').focus();
      await press('Generate link');
      expect(alert()).toBe('This file is fully locked and cannot be shared');
      expect(document.activeElement).toBe(button('Generate link'));
      expect(document.body.querySelector('[aria-invalid]')).toBeNull();
    });

    it('sends everything that was set in the options after they are closed', async () => {
      await render(7);
      await press('By link');
      await press('Advanced options');
      await type(passwordField(), 'long enough');
      await type(limitField(), '5');
      await type(document.body.querySelector<HTMLInputElement>('[data-testid="share-title"]')!, 'Q4 numbers');
      for (const id of ['share-view-only', 'share-strip-metadata']) {
        await act(async () => { document.body.querySelector<HTMLInputElement>(`[data-testid="${id}"]`)!.click(); });
      }
      await press('Advanced options');
      expect(isOpen()).toBe(false);
      await press('Generate link');
      expect(sent()).toMatchObject({ password: 'long enough', max_downloads: 5, title: 'Q4 numbers', lock_mode: 'view_only', strip_metadata: true });
    });

    // Beside the recipients it looks like a sign-in form, and a password
    // manager fills those in without being asked, seen or not.
    it('has no password field in the page while the options are closed', async () => {
      await render(7);
      expect(passwordField()).toBeNull();
      await press('Advanced options');
      await type(passwordField(), 'long enough');
      await press('Advanced options');
      expect(passwordField()).toBeNull();
      expect(shown(limitField())).toBe(false);
      await press('Advanced options');
      expect(passwordField().value).toBe('long enough');
    });
  });

  it('makes a link whatever is left in the recipients field', async () => {
    await render(7);
    await type(emailField(), 'ada@example');
    await key(emailField(), 'Enter');
    await press('By link');
    expect(alert()).toBeUndefined();
    await press('Generate link');
    expect(sent()).not.toHaveProperty('emails');
  });
});

/**
 * The dialog can be closed while a request runs, and opened again for another
 * item. The answer for the first one must leave the second dialog alone.
 */
describe('ShareModal closed before the answer came', () => {
  type Item = { target: ShareTarget; name: string };
  const A: Item = { target: { kind: 'file', fileIds: ['fa'] }, name: 'a.pdf' };
  const B: Item = { target: { kind: 'file', fileIds: ['fb'] }, name: 'b.pdf' };
  const LINK_A = 'https://dosya.dev/s/of-a';
  const LINK_B = 'https://dosya.dev/s/of-b';
  let show!: (item: Item | null) => Promise<void>;
  let closed = 0;
  let waiting: { path: string; body: Record<string, unknown>; answer: (r: unknown) => Promise<void> }[] = [];
  const copied = vi.fn<(text: string) => Promise<void>>(async () => {});

  beforeEach(async () => {
    closed = 0;
    waiting = [];
    copied.mockClear();
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copied } });
    apiMock.mockImplementation((path: string, init?: RequestInit) => {
      if (init?.method !== 'POST') return Promise.resolve({ ok: true, settings: null });
      return new Promise((resolve) => {
        waiting.push({
          path,
          body: JSON.parse(init.body as string) as Record<string, unknown>,
          answer: (r) => act(async () => { resolve(r); await Promise.resolve(); await Promise.resolve(); }),
        });
      });
    });
    let setItem!: (item: Item | null) => void;
    function Host() {
      const [item, set] = useState<Item | null>(null);
      setItem = set;
      return <ShareModal open={!!item} target={item?.target ?? null} name={item?.name ?? ''} onClose={() => { closed += 1; set(null); }} />;
    }
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root!.render(<Host />); });
    show = (item) => act(async () => { setItem(item); await Promise.resolve(); await Promise.resolve(); });
  });
  afterEach(() => {
    document.getElementById('toast-root')?.remove();
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  const dialog = () => document.body.querySelector('[role="dialog"]');
  const button = (label: string) => [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
  const press = (label: string) => act(async () => { button(label)!.click(); await Promise.resolve(); await Promise.resolve(); });
  const type = (selector: string, value: string) => act(async () => {
    const el = document.body.querySelector<HTMLInputElement>(selector)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const said = () => document.getElementById('toast-root')?.textContent ?? '';

  it('shows and copies no link of the first item in the dialog of the second', async () => {
    await show(A);
    await press('By link');
    await press('Generate link');
    await press('Cancel');
    await show(B);
    await press('By link');
    await waiting[0].answer({ ok: true, link: { url: LINK_A } });
    expect(dialog()!.textContent).toContain('b.pdf');
    expect(dialog()!.textContent).not.toContain(LINK_A);
    expect(copied).not.toHaveBeenCalled();
    // The link of the first item does exist now, and that is said.
    expect(said()).toContain('Link created');
    expect(said()).toContain('a.pdf');

    await press('Generate link');
    expect(waiting[1].path).toBe('/api/files/fb/share');
    await waiting[1].answer({ ok: true, link: { url: LINK_B } });
    expect(dialog()!.textContent).toContain(LINK_B);
    expect(copied.mock.calls).toEqual([[LINK_B]]);
  });

  it('keeps the second dialog open with what was typed into it once the first share is sent', async () => {
    await show(A);
    await type('input[type="email"]', 'ada@example.com');
    await press('Send');
    await press('Cancel');
    await show(B);
    await type('input[type="email"]', 'grace@example.com');
    await press('Advanced options');
    await type('input[type="password"]', 'correct horse');
    await waiting[0].answer({ ok: true });
    expect(said()).toContain('Private share sent');
    expect(dialog()!.textContent).toContain('b.pdf');
    await press('Send');
    expect(waiting).toHaveLength(2);
    expect(waiting[1].path).toBe('/api/files/fb/share-email');
    expect(waiting[1].body).toMatchObject({ emails: ['grace@example.com'], password: 'correct horse' });
  });

  it('does not end the sending of the second share with the answer for the first', async () => {
    await show(A);
    await press('By link');
    await press('Generate link');
    await press('Cancel');
    await show(B);
    await press('By link');
    await press('Generate link');
    await waiting[0].answer({ ok: false, error: 'This file is fully locked and cannot be shared' });
    expect(button('Generate link')).toBeUndefined();
    expect(dialog()!.querySelector('[role="alert"]')).toBeNull();
    await waiting[1].answer({ ok: true, link: { url: LINK_B } });
    expect(dialog()!.textContent).toContain(LINK_B);
  });

  it.each([['By email', 'Send'], ['By link', 'Generate link']])('says outside the dialog that a share %s failed', async (tab, send) => {
    await show(A);
    await type('input[type="email"]', 'ada@example.com');
    await press(tab);
    await press(send);
    await press('Cancel');
    await show(B);
    await waiting[0].answer({ ok: false, error: 'This file is fully locked and cannot be shared' });
    expect(dialog()!.querySelector('[role="alert"]')).toBeNull();
    expect(said()).toContain('a.pdf');
    expect(said()).toContain('This file is fully locked and cannot be shared');
  });

  it('still copies the link when nothing else was opened, and starts the next dialog without it', async () => {
    await show(A);
    await press('By link');
    await press('Generate link');
    await press('Cancel');
    await waiting[0].answer({ ok: true, link: { url: LINK_A } });
    expect(copied.mock.calls).toEqual([[LINK_A]]);
    await show(B);
    expect(dialog()!.textContent).not.toContain(LINK_A);
    expect(button('Send')).toBeTruthy();
  });

  it('still has the list read again after the mail went out, when nothing else was opened', async () => {
    await show(A);
    await type('input[type="email"]', 'ada@example.com');
    await press('Send');
    await press('Cancel');
    expect(closed).toBe(1);
    await waiting[0].answer({ ok: true });
    expect(closed).toBe(2);
  });
});

// The note (title + message) travels with the link and is shown to the
// recipient on the share page, so it goes in BOTH request bodies: the title
// used to be collected and never sent, and the message only went with an
// email. Blank fields are dropped rather than sent as "" so the API stores
// null; the ceilings mirror the API's 120 / 500.
describe('ShareModal note', () => {
  const bodyOf = (path: string) => {
    const call = apiMock.mock.calls.find(([p, init]) => String(p).includes(path) && (init as RequestInit | undefined)?.method === 'POST');
    expect(call, `POST to ${path}`).toBeTruthy();
    return JSON.parse((call![1] as RequestInit).body as string) as Record<string, unknown>;
  };

  async function openAdvanced() {
    const toggle = [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Advanced options')!;
    await act(async () => { toggle.click(); await Promise.resolve(); });
  }

  async function openLinkTab() {
    const byLink = [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'By link')!;
    await act(async () => { byLink.click(); await Promise.resolve(); });
  }

  async function typeInto(testId: string, value: string) {
    const el = document.body.querySelector(`[data-testid="${testId}"]`) as HTMLInputElement | HTMLTextAreaElement | null;
    expect(el, testId).toBeTruthy();
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
    await act(async () => {
      setter.call(el, value);
      el!.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    });
  }

  async function addRecipient() {
    const input = document.body.querySelector('input[type="email"], input[placeholder*="mail" i]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(input, 'a@b.co');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await Promise.resolve();
    });
  }

  async function submit() {
    const button = [...document.body.querySelectorAll('button')]
      .find((b) => ['Send', 'Generate link'].includes(b.textContent?.trim() ?? ''))!;
    await act(async () => { button.click(); await Promise.resolve(); await Promise.resolve(); });
  }

  it('shows the message field on the link tab too, with the share page hint', async () => {
    await render(7);
    await openLinkTab();
    await openAdvanced();
    expect(document.body.querySelector('[data-testid="share-message"]')).toBeTruthy();
    expect(document.body.querySelector('[data-testid="share-title"]')).toBeTruthy();
    expect(document.body.textContent).toContain('Shown to the recipient on the share page');
    expect(document.body.textContent).toContain('0/120');
    expect(document.body.textContent).toContain('0/500');
  });

  it('sends a trimmed title and message with a link', async () => {
    await render(7);
    await openLinkTab();
    await openAdvanced();
    await typeInto('share-title', '  Q4 numbers  ');
    await typeInto('share-message', ' Page 4 has the split. ');
    await submit();
    const body = bodyOf('/api/files/f1/share');
    expect(body.title).toBe('Q4 numbers');
    expect(body.message).toBe('Page 4 has the split.');
  });

  it('sends neither field when both are left blank', async () => {
    await render(7);
    await openLinkTab();
    await openAdvanced();
    await typeInto('share-message', '   ');
    await submit();
    const body = bodyOf('/api/files/f1/share');
    expect(body).not.toHaveProperty('title');
    expect(body).not.toHaveProperty('message');
  });

  it('carries the title on a share by email too', async () => {
    await render(7);
    await addRecipient();
    await openAdvanced();
    await typeInto('share-title', 'Q4 numbers');
    await typeInto('share-message', 'See page 4.');
    await submit();
    const body = bodyOf('/api/files/f1/share-email');
    expect(body.title).toBe('Q4 numbers');
    expect(body.message).toBe('See page 4.');
  });
});

// The API clamps a Free creator's links to 7 days without refusing, so a
// "Never" pick came back as 7 days with nothing said. The picker now locks
// every option past the cap and says why.
describe('ShareModal on the Free plan', () => {
  afterEach(() => { useSession.setState({ user: null }); });

  async function renderFree(defaultDays: number | null) {
    useSession.setState({ user: { plan: { id: 'free', name: 'Free' } } as never });
    apiMock.mockImplementation(async (path: string) => (
      path.endsWith('/settings') ? { ok: true, settings: { default_share_expiry_days: defaultDays } } : { ok: true }
    ));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <MemoryRouter>
          <ShareModal open target={{ kind: 'file', fileIds: ['f1'] }} name="report.pdf" onClose={() => {}} />
        </MemoryRouter>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  async function openPicker() {
    const trigger = [...document.body.querySelectorAll('button')].find((b) => b.getAttribute('role') === 'combobox')!;
    await act(async () => { trigger.click(); await Promise.resolve(); });
    return [...document.body.querySelectorAll('[role="option"]')];
  }

  it('locks the options past 7 days and leaves the rest open', async () => {
    await renderFree(null);
    const options = await openPicker();
    const disabled = (label: string) => options.find((o) => o.textContent?.trim() === label)?.hasAttribute('data-disabled');
    expect(disabled('Never')).toBe(true);
    expect(disabled('30 days')).toBe(true);
    expect(disabled('90 days')).toBe(true);
    expect(disabled('Custom date…')).toBe(true);
    expect(disabled('7 days')).toBe(false);
    expect(disabled('24 hours')).toBe(false);
  });

  it('starts at 7 days even when the workspace default is longer', async () => {
    await renderFree(30);
    const trigger = [...document.body.querySelectorAll('button')].find((b) => b.getAttribute('role') === 'combobox')!;
    expect(trigger.textContent).toContain('7 days');
  });

  it('takes the longest preset inside a between-presets default instead of a custom date', async () => {
    await renderFree(3);
    expect(document.body.querySelector('input[type="datetime-local"]')).toBeNull();
    const trigger = [...document.body.querySelectorAll('button')].find((b) => b.getAttribute('role') === 'combobox')!;
    expect(trigger.textContent).toContain('24 hours');
  });

  it('says why under the picker, with a way to upgrade', async () => {
    await renderFree(null);
    expect(document.body.textContent).toContain('Free plan links last up to 7 days.');
    expect(document.body.querySelector('a[href="/billing?upgrade=1"]')).not.toBeNull();
  });
});

describe('isExpiryLockedOnFree', () => {
  it('locks only what outlives 7 days', () => {
    expect(isExpiryLockedOnFree('never')).toBe(true);
    expect(isExpiryLockedOnFree('2592000')).toBe(true);
    expect(isExpiryLockedOnFree('604800')).toBe(false);
    expect(isExpiryLockedOnFree('3600')).toBe(false);
    expect(isExpiryLockedOnFree('custom')).toBe(true);
  });
});
