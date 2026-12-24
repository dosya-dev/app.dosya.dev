/**
 * The edit form of a webhook sends what the person changed and nothing else:
 * it can stay open while a colleague edits the same webhook, and a field sent
 * back unchanged would undo their work without a word. And the deliveries list
 * is where people read what their receiver answered, so it always shows that.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

interface Hook {
  id: string; url: string; events: string[]; description: string | null;
  active: number; consecutive_failures: number; disabled_at: number | null; created_at: number;
}

// The webhook as the server holds it. A PATCH is applied the way
// PATCH /api/webhooks/:id does it: a field that is not in the body is left alone.
let server: Hook;
let writes: { method: string; path: string; body: Record<string, unknown> }[] = [];
let deliveries: Record<string, unknown>[] = [];
/** When set, the answer to a reload of the list waits for it. */
let hold: Promise<void> | null = null;

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  api: async (path: string, init?: { method?: string; body?: string }) => {
    if (init?.method) {
      const body = init.body ? JSON.parse(init.body) as Record<string, unknown> : {};
      writes.push({ method: init.method, path, body });
      if (init.method === 'PATCH') server = { ...server, ...body, ...('active' in body ? { active: body.active ? 1 : 0 } : {}) } as Hook;
      return { ok: true, webhook: { id: 'wh_2', url: body.url, secret: 'whsec_new' } };
    }
    if (path.includes('/deliveries')) return { ok: true, deliveries, pagination: { page: 1, per_page: 10, total: deliveries.length, total_pages: 1 } };
    const answer = { ok: true, webhooks: [structuredClone(server)] };
    await hold;
    return answer;
  },
}));
vi.mock('@/stores/workspace', () => ({ useWorkspace: (sel: (s: { activeId: string }) => unknown) => sel({ activeId: 'ws_1' }) }));
const toastSuccess = vi.fn();
vi.mock('@/lib/toast', () => ({ toast: { success: (...a: unknown[]) => toastSuccess(...a), error: vi.fn(), info: vi.fn() } }));

const { default: WebhooksPage } = await import('./webhooks');

vi.setConfig({ testTimeout: 20_000 });
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // Base UI's Checkbox re-dispatches a click as a PointerEvent; jsdom has none.
  const w = window as unknown as { PointerEvent?: typeof MouseEvent; MouseEvent: typeof MouseEvent };
  if (!w.PointerEvent) w.PointerEvent = w.MouseEvent;
});

let root: Root | null = null;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const buttons = (text: string) => [...document.querySelectorAll('button')].filter((b) => b.textContent?.trim() === text);
const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); await flush(); };
const field = (label: string) => {
  const l = [...document.querySelectorAll('label')].find((x) => x.textContent?.trim() === label)!;
  return document.getElementById(l.htmlFor) as HTMLInputElement | HTMLTextAreaElement;
};
const checkbox = (label: string) =>
  [...document.querySelectorAll('label')].find((x) => x.textContent?.startsWith(label))!.querySelector<HTMLElement>('[role="checkbox"]')!;
const type = async (el: HTMLInputElement | HTMLTextAreaElement, v: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const save = () => click(buttons('Save changes')[0]);
const patches = () => writes.filter((w) => w.method === 'PATCH').map((w) => w.body);

async function render() {
  const box = document.createElement('div');
  document.body.appendChild(box);
  root = createRoot(box);
  await act(async () => { root!.render(<MemoryRouter><WebhooksPage /></MemoryRouter>); });
  await flush();
}
async function openForm() { await render(); await click(buttons('Edit')[0]); }

beforeEach(() => {
  server = {
    id: 'wh_1', url: 'https://example.com/hook', events: ['file.uploaded'], description: 'orders',
    active: 1, consecutive_failures: 0, disabled_at: null, created_at: 1_760_000_000,
  };
  writes = []; deliveries = []; hold = null; toastSuccess.mockReset();
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  document.body.innerHTML = '';
});

describe('editing a webhook', () => {
  it('a new description leaves alone what a colleague changed while the form was open', async () => {
    server.active = 0;
    await openForm();
    // Meanwhile, elsewhere: switched on, moved to another address, and one more event.
    server = { ...server, active: 1, url: 'https://moved.example.com/hook', events: ['file.uploaded', 'share.accessed'] };

    await type(field('Description (optional)'), 'orders and invoices');
    await save();

    expect(patches()).toEqual([{ description: 'orders and invoices' }]);
    expect(server).toMatchObject({ active: 1, url: 'https://moved.example.com/hook', events: ['file.uploaded', 'share.accessed'] });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.body.textContent).toContain('https://moved.example.com/hook');
  });

  it.each<[string, () => Promise<void>, Record<string, unknown>]>([
    ['the address', () => type(field('Endpoint URL'), ' https://new.example.com/hook '), { url: 'https://new.example.com/hook' }],
    ['the events', () => click(checkbox('File deleted')), { events: ['file.uploaded', 'file.deleted'] }],
    ['a cleared description', () => type(field('Description (optional)'), '  '), { description: null }],
    ['switching it off', () => click(checkbox('Active')), { active: false }],
  ])('sends %s and nothing else', async (_what, change, body) => {
    await openForm();
    await change();
    await save();
    expect(patches()).toEqual([body]);
    expect(toastSuccess).toHaveBeenCalledTimes(1);
  });

  it('something changed and changed back is not a change', async () => {
    await openForm();
    await click(checkbox('File deleted'));
    await click(checkbox('File deleted'));
    await click(checkbox('Active'));
    await click(checkbox('Active'));
    await type(field('Endpoint URL'), 'https://new.example.com/hook');
    await save();
    expect(patches()).toEqual([{ url: 'https://new.example.com/hook' }]);
  });

  it('a save without a change sends nothing, closes, and shows what is there now', async () => {
    await openForm();
    server = { ...server, description: 'changed by a colleague' };
    await save();
    expect(patches()).toEqual([]);
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.body.textContent).toContain('changed by a colleague');
  });

  it('does not switch off a webhook that was switched on a moment before the form was opened', async () => {
    server = { ...server, active: 0, disabled_at: 1_760_000_500, consecutive_failures: 15 };
    await render();
    // The list has not come back yet, so the form still opens with "off".
    let arrive!: () => void;
    hold = new Promise((r) => { arrive = r; });
    await click(buttons('Re-enable')[0]);
    await click(buttons('Edit')[0]);
    expect(checkbox('Active').getAttribute('aria-checked')).toBe('false');
    arrive();
    await flush();

    await type(field('Description (optional)'), 'fixed');
    await save();
    expect(patches()).toEqual([{ active: true }, { description: 'fixed' }]);
    expect(server.active).toBe(1);
  });

  it('a new webhook is still sent whole', async () => {
    await render();
    await click(buttons('New endpoint')[0]);
    await type(field('Endpoint URL'), 'https://example.com/second');
    await click(checkbox('File uploaded'));
    await click(buttons('Create endpoint')[0]);
    expect(writes).toEqual([{ method: 'POST', path: '/api/webhooks', body: { workspace_id: 'ws_1', url: 'https://example.com/second', events: ['file.uploaded'] } }]);
  });
});

describe('the deliveries of a webhook', () => {
  const delivery = (id: string, over: Record<string, unknown>) => ({
    id, event_id: `evt_${id}`, event_type: 'file.uploaded', status: 'failed', attempts: 1, next_attempt_at: null,
    last_attempt_at: 1_760_000_000, response_status: 422, response_snippet: null, error: null, created_at: 1_760_000_000, ...over,
  });

  it('still show what the receiver answered when the webhook was switched off, and say that it was', async () => {
    deliveries = [
      delivery('ended', { error: 'endpoint switched off', response_snippet: 'missing field: customer_id' }),
      delivery('answered', { response_snippet: 'missing field: customer_id' }),
      delivery('unreachable', { response_status: null, error: 'connect ECONNREFUSED' }),
      delivery('silent', { response_status: 500, response_snippet: '' }),
    ];
    await render();
    await click(buttons('Deliveries')[0]);
    const response = [...document.querySelectorAll('tbody tr')].map((tr) => tr.querySelectorAll('td')[3]);
    expect(response.map((td) => td.getAttribute('title'))).toEqual([
      'endpoint switched off\nmissing field: customer_id', 'missing field: customer_id', 'connect ECONNREFUSED', null,
    ]);
    expect(response.map((td) => td.textContent)).toEqual(['422', '422', 'Error', '500']);
  });
});
