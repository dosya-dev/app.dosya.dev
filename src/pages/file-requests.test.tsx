import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { default: FileRequestsPage } = await import('./file-requests');
const { useWorkspace } = await import('@/stores/workspace');
const { ApiError } = await import('@/api/client');
const { toast } = await import('@/lib/toast');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  useWorkspace.setState({ activeId: 'ws_1' });
  // Base UI's Checkbox re-dispatches the click as a PointerEvent on its hidden
  // <input>; jsdom has none, so alias it to MouseEvent (as select-checkbox.test does).
  const w = window as unknown as { PointerEvent?: typeof MouseEvent; MouseEvent: typeof MouseEvent };
  if (!w.PointerEvent) w.PointerEvent = w.MouseEvent;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  apiMock.mockReset();
});

const EXPIRES_AT = Math.floor(Date.now() / 1000) + 30 * 86_400;

const REQUEST = {
  id: 'fr_1', title: 'Invoices', url: 'https://x/t', is_revoked: 0, is_password_protected: 0,
  expires_at: EXPIRES_AT, created_at: 1_700_000_000, created_by_name: 'Ada', upload_count: 2,
  message: null, folder_id: null, folder_name: null, allowed_extensions: null,
  max_file_size_bytes: null, max_files: null,
};

async function render() {
  apiMock.mockImplementation(async (path: string) =>
    (path.startsWith('/api/file-requests') ? { ok: true, requests: [REQUEST] } : { ok: true }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  // The page renders FilesSidebar, which asks usePermissions (react-query)
  // for whether to show the Deleted row - so it needs a client like the app has.
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter><FileRequestsPage /></MemoryRouter>
      </QueryClientProvider>,
    );
    await Promise.resolve();
    await Promise.resolve();
  });
}

// F6 (field report): the expiry line pinned 'en-US', so a German or Turkish
// viewer got a US-formatted date. Watched at the call rather than grepped for,
// so the assertion holds in any locale and however the string is built.
describe('FileRequestsPage expiry date', () => {
  it('formats in the viewer\'s locale', async () => {
    const spy = vi.spyOn(Date.prototype, 'toLocaleDateString');
    await render();
    expect(container!.textContent).toContain('Invoices');
    expect(spy).toHaveBeenCalled();
    for (const [locale] of spy.mock.calls) expect(locale).toBeUndefined();
    expect(container!.textContent).toContain(
      new Date(EXPIRES_AT * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
    );
    spy.mockRestore();
  });
});

// "Put each uploader in their own folder": on by default for a new request,
// and what the box says is what the create call asks for.
describe('FileRequestsPage create dialog', () => {
  const click = async (el: Element | null | undefined) => {
    expect(el).toBeTruthy();
    await act(async () => {
      (el as HTMLElement).click();
      await Promise.resolve();
    });
  };
  const byText = (text: string) =>
    [...document.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(text));
  const createBody = () => {
    const call = apiMock.mock.calls.find(([path]) => path === '/api/file-requests/create');
    return call ? JSON.parse((call[1] as { body: string }).body) : undefined;
  };

  async function openLinkMode() {
    await render();
    await click(byText('New request'));
    const linkTab = [...document.querySelectorAll('[role="tab"]')].find((t) => /link/i.test(t.textContent ?? ''));
    await act(async () => {
      linkTab!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      (linkTab as HTMLElement).click();
      await Promise.resolve();
    });
  }

  it('sends uploader_folders: true unless the box is cleared', async () => {
    await openLinkMode();
    const box = document.querySelector('[data-testid="uploader-folders"]');
    expect(box?.getAttribute('aria-checked') ?? box?.getAttribute('data-state')).toMatch(/true|checked/);
    await click(byText('Generate link'));
    expect(createBody()).toMatchObject({ uploader_folders: true });
  });

  it('sends uploader_folders: false when the box is cleared', async () => {
    await openLinkMode();
    await click(document.querySelector('[data-testid="uploader-folders"]'));
    await click(byText('Generate link'));
    expect(createBody()).toMatchObject({ uploader_folders: false });
  });

  // What was typed is used or refused, never left out: a page without it takes
  // files from more people, or reaches fewer, than the one that was asked for.
  describe('input it cannot use', () => {
    const setValue = (el: HTMLInputElement, value: string) =>
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    const type = (el: HTMLInputElement, value: string) => act(async () => {
      setValue(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    /** The text a paste leaves in the field, and the event the browser sends for it. */
    const paste = (el: HTMLInputElement, text: string) => act(async () => {
      setValue(el, el.value + text.replace(/\n/g, ' '));
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }));
    });
    const key = (el: HTMLElement, k: string) => act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });
    const leave = (el: HTMLElement) => act(async () => { el.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
    const field = (label: string) => {
      const el = [...document.querySelectorAll('label')].find((l) => l.textContent === label)?.control;
      expect(el, label).toBeTruthy();
      return el as HTMLInputElement;
    };
    const emails = () => field('Email addresses');
    const people = () => [...document.querySelectorAll('button[aria-label^="Remove "]')].map((b) => b.parentElement!.textContent);
    const alert = () => document.querySelector('[role="dialog"] [role="alert"]')?.textContent;
    /** Text in a number field: its value reads "", and only `validity` tells. */
    const typeText = (el: HTMLInputElement) => {
      Object.defineProperty(el, 'validity', { configurable: true, value: { badInput: true, valid: false } });
      return vi.spyOn(el, 'reportValidity').mockReturnValue(false);
    };
    async function openEmailMode() {
      await render();
      await click(byText('New request'));
    }

    it.each([['a few spaces', '   '], ['eight spaces', ' '.repeat(8)], ['eight invisible characters', '\u200b'.repeat(8)]])(
      'makes no page with %s typed as the password, and says so at the field', async (_what, typed) => {
        await openLinkMode();
        await type(field('Password (opt)'), typed);
        await click(byText('Generate link'));
        expect(createBody()).toBeUndefined();
        expect(alert()).toBe('Password must be at least 8 characters.');
        expect(field('Password (opt)').value).toBe(typed);
        expect(field('Password (opt)').getAttribute('aria-invalid')).toBe('true');
        expect(document.activeElement).toBe(field('Password (opt)'));

        await type(field('Password (opt)'), ' correct horse ');
        expect(alert()).toBeUndefined();
        expect(field('Password (opt)').getAttribute('aria-invalid')).toBeNull();
        await click(byText('Generate link'));
        expect(createBody()).toMatchObject({ password: 'correct horse' });
      });

    it('makes a page without a password when the field is empty', async () => {
      await openLinkMode();
      await click(byText('Generate link'));
      expect(createBody()).not.toHaveProperty('password');
    });

    it('keeps a mistyped address in the field and does not send to the others until it is right', async () => {
      await openEmailMode();
      await type(emails(), 'ada@example.com');
      await key(emails(), 'Enter');
      await type(emails(), 'grace@example');
      await key(emails(), 'Enter');
      expect(emails().value).toBe('grace@example');
      expect(alert()).toBe('Enter a valid email address');
      await leave(emails());
      expect(emails().value).toBe('grace@example');
      byText('Send request')!.focus();
      await click(byText('Send request'));
      expect(createBody()).toBeUndefined();
      expect(alert()).toBe('Enter a valid email address');
      expect(emails().getAttribute('aria-invalid')).toBe('true');
      expect(document.activeElement).toBe(emails());

      await type(emails(), 'grace@example.com');
      await key(emails(), 'Enter');
      expect(alert()).toBeUndefined();
      await click(byText('Send request'));
      expect(createBody()).toMatchObject({ emails: ['ada@example.com', 'grace@example.com'] });
    });

    it('names the person whose invitation did not go out', async () => {
      await openEmailMode();
      apiMock.mockImplementation(async (path: string) => (path === '/api/file-requests/create'
        ? { ok: true, invited: 2, not_mailed: ['grace@example.com'] }
        : { ok: true, requests: [REQUEST] }));
      const ok = vi.spyOn(toast, 'success');
      const bad = vi.spyOn(toast, 'error');
      await paste(emails(), 'ada@example.com, grace@example.com, ');
      await click(byText('Send request'));
      expect(createBody()).toMatchObject({ emails: ['ada@example.com', 'grace@example.com'] });
      expect(ok).not.toHaveBeenCalled();
      expect(bad).toHaveBeenCalledWith('Sent to 1 of 2. Could not reach: grace@example.com.');
      ok.mockRestore(); bad.mockRestore();
    });

    it('sends to an address that is still in the field', async () => {
      await openEmailMode();
      await type(emails(), 'Ada@Example.com');
      await click(byText('Send request'));
      expect(createBody()).toMatchObject({ emails: ['ada@example.com'] });
    });

    it('adds every address of a pasted list, once each, and keeps what is not one', async () => {
      await openEmailMode();
      await paste(emails(), 'Ada <Ada@example.com>\ngrace@example.com; ada@example.com, joan@example');
      expect(people()).toEqual(['ada@example.com', 'grace@example.com']);
      expect(emails().value).toBe('joan@example');
      await click(byText('Send request'));
      expect(createBody()).toBeUndefined();
    });

    it('sends to contacts that were copied with their names', async () => {
      await openEmailMode();
      await paste(emails(), 'Ada Lovelace <ada@example.com>, "Ray, Bob" <bob@example.com>\nmailto:joan@example.com');
      expect(emails().value).toBe('');
      await click(byText('Send request'));
      expect(alert()).toBeUndefined();
      expect(createBody()).toMatchObject({ emails: ['ada@example.com', 'bob@example.com', 'joan@example.com'] });
    });

    it.each([[2, 'Request sent to 2 recipients'], [undefined, 'Request sent to 3 recipients']])(
      'says how many people the server kept (%s)', async (invited, said) => {
        await openEmailMode();
        const answered = vi.spyOn(toast, 'success');
        apiMock.mockResolvedValue({ ok: true, requests: [], request: { url: 'https://x/t' }, invited });
        await type(emails(), 'ada@example.com, bob@example.com, joan@example.com');
        await click(byText('Send request'));
        expect(createBody().emails).toHaveLength(3);
        expect(answered.mock.calls.map(([, text]) => text)).toEqual([said]);
        answered.mockRestore();
      });

    it('shows what the server says about too many people, and keeps the list', async () => {
      await openEmailMode();
      const tooMany = 'You can invite up to 100 people to one request. Make a second request for the rest.';
      await paste(emails(), Array.from({ length: 101 }, (_, i) => `p${i}@example.com`).join('\n'));
      apiMock.mockRejectedValue(new ApiError(400, JSON.stringify({ ok: false, error: tooMany })));
      await click(byText('Send request'));
      expect(alert()).toBe(tooMany);
      expect(people()).toHaveLength(101);
    });

    // The server leaves such an address out and says nothing, so the page
    // would report one person more than it wrote to.
    it('refuses an address only the server would find wrong', async () => {
      await openEmailMode();
      await type(emails(), 'ada@example.c');
      await click(byText('Send request'));
      expect(createBody()).toBeUndefined();
      expect(alert()).toBe('Enter a valid email address');
    });

    it('makes a link whatever is left in the address field', async () => {
      await openLinkMode();
      await act(async () => {
        const tab = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((el) => /email/i.test(el.textContent ?? ''))!;
        tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
        tab.click();
      });
      await type(emails(), 'ada@example');
      await key(emails(), 'Enter');
      await act(async () => {
        const tab = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((el) => /link/i.test(el.textContent ?? ''))!;
        tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
        tab.click();
      });
      expect(alert()).toBeUndefined();
      await click(byText('Generate link'));
      expect(createBody()).not.toHaveProperty('emails');
    });

    it.each(['Max file size (MB)', 'Max files'])('makes no page when "%s" holds something that is not a number', async (label) => {
      await openLinkMode();
      await click(byText('Advanced options'));
      const el = field(label);
      const shown = typeText(el);
      await click(byText('Generate link'));
      expect(createBody()).toBeUndefined();
      expect(document.activeElement).toBe(el);
      expect(shown).toHaveBeenCalled();
    });

    // Folded away, the field used to be thrown out with what was typed in it.
    it('finds it in a section that was folded away again, and opens the section', async () => {
      await openLinkMode();
      await click(byText('Advanced options'));
      const el = field('Max files');
      const shown = typeText(el);
      await click(byText('Advanced options'));
      expect(byText('Advanced options')!.getAttribute('aria-expanded')).toBe('false');
      await click(byText('Generate link'));
      expect(createBody()).toBeUndefined();
      expect(byText('Advanced options')!.getAttribute('aria-expanded')).toBe('true');
      expect(field('Max files')).toBe(el);
      expect(document.activeElement).toBe(el);
      expect(shown).toHaveBeenCalled();
    });

    // A page made with 0 is full before the first file.
    it.each(['0', '-2', '1.5'])('makes no page for %s files', async (typed) => {
      await openLinkMode();
      await click(byText('Advanced options'));
      await type(field('Max files'), typed);
      await click(byText('Generate link'));
      expect(createBody()).toBeUndefined();
      expect(document.activeElement).toBe(field('Max files'));
    });

    // Taken as "no limit" by the server, the opposite of what it looks like.
    it.each(['0', '0.0', '-1'])('makes no page for a size of %s MB', async (typed) => {
      await openLinkMode();
      await click(byText('Advanced options'));
      await type(field('Max file size (MB)'), typed);
      await click(byText('Generate link'));
      expect(createBody()).toBeUndefined();
      expect(document.activeElement).toBe(field('Max file size (MB)'));
    });

    it('lets the arrows of the size field count in whole megabytes', async () => {
      await openLinkMode();
      await click(byText('Advanced options'));
      const el = field('Max file size (MB)');
      expect(el.min).toBe('0');
      await type(el, '1');
      expect(el.min).toBe('0');
    });

    it('sends the limits it can use, a part of a megabyte too', async () => {
      await openLinkMode();
      await click(byText('Advanced options'));
      await type(field('Max file size (MB)'), '0.5');
      await type(field('Max files'), '12');
      await click(byText('Advanced options'));
      await click(byText('Generate link'));
      expect(createBody()).toMatchObject({ max_file_size_mb: 0.5, max_files: 12 });
    });
  });
});
