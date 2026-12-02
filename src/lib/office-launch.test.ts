import { describe, it, expect } from 'vitest';
import { officeUiLocale, postToHost } from '@/lib/office-launch';

describe('office launch page', () => {
  it('picks a language-region tag for Office', () => {
    expect(officeUiLocale('de', 'de-AT')).toBe('de-AT');
    expect(officeUiLocale('de', 'en-US')).toBe('de');
    expect(officeUiLocale('zh-Hans', 'en-US')).toBe('zh-CN');
    expect(officeUiLocale('en', undefined)).toBe('en-US');
    expect(officeUiLocale('pt-BR', 'pt-BR')).toBe('pt-BR');
  });

  it('posts the token in the body to the host page and forwards only wd* params', () => {
    const form = postToHost(
      { ok: true, host_url: 'https://office.dosya.dev/api/wopi/host', access_token: 'tok', access_token_ttl: 123, mode: 'view' },
      new URLSearchParams('action=edit&wdOrigin=OFFICECOM&access_token=leak'),
    );
    expect(form.method.toLowerCase()).toBe('post');
    expect(form.action).toBe('https://office.dosya.dev/api/wopi/host?wdOrigin=OFFICECOM');
    const fields = Object.fromEntries([...form.querySelectorAll('input')].map((i) => [i.name, i.value]));
    expect(fields).toMatchObject({ access_token: 'tok', access_token_ttl: '123', action: 'view' });
    expect(form.action).not.toContain('tok');
    form.remove();
  });
});

describe('office app mapping', () => {
  it('picks the app Microsoft names on the button', async () => {
    const { officeAppFor } = await import('@/lib/office-launch');
    expect(officeAppFor('Plan.DOCX')).toBe('word');
    expect(officeAppFor('budget.xlsx')).toBe('excel');
    expect(officeAppFor('deck.pptx')).toBe('powerpoint');
    expect(officeAppFor('t.wopitestx')).toBe('word');
    expect(officeAppFor('photo.jpg')).toBeNull();
    expect(officeAppFor('README')).toBeNull();
  });
});

describe('openInOffice', () => {
  it('mints a token and posts it straight to the host page', async () => {
    const { vi } = await import('vitest');
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ ok: true, host_url: 'https://office.dosya.dev/api/wopi/host', access_token: 'tok', access_token_ttl: 9, mode: 'edit' }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const submitted: HTMLFormElement[] = [];
    const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(function (this: HTMLFormElement) { submitted.push(this); });
    const { openInOffice } = await import('@/lib/office-launch');
    await openInOffice('fil_1', { win: {} as Window });
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/files/fil_1/wopi-launch');
    expect(submitted).toHaveLength(1);
    expect(submitted[0].action).toBe('https://office.dosya.dev/api/wopi/host');
    submit.mockRestore();
    vi.unstubAllGlobals();
  });
});
