import { afterEach, describe, it, expect, vi } from 'vitest';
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
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ action: 'edit' });
    submit.mockRestore();
    vi.unstubAllGlobals();
  });

  it('asks for the test site only when the tester switch is set', async () => {
    const { officeSite, OFFICE_SITE_KEY } = await import('@/lib/office-launch');
    expect(officeSite()).toBeUndefined();
    localStorage.setItem(OFFICE_SITE_KEY, 'test');
    expect(officeSite()).toBe('test');
    localStorage.setItem(OFFICE_SITE_KEY, 'prod');
    expect(officeSite()).toBeUndefined();
    localStorage.removeItem(OFFICE_SITE_KEY);
  });

  it('shows the Office entry points only while the tester switch is on or test', async () => {
    const { officeSwitchOn, officeSite, OFFICE_SITE_KEY } = await import('@/lib/office-launch');
    expect(officeSwitchOn()).toBe(false);
    localStorage.setItem(OFFICE_SITE_KEY, 'on');
    expect(officeSwitchOn()).toBe(true);
    expect(officeSite()).toBeUndefined();
    localStorage.setItem(OFFICE_SITE_KEY, 'test');
    expect(officeSwitchOn()).toBe(true);
    localStorage.setItem(OFFICE_SITE_KEY, 'yes');
    expect(officeSwitchOn()).toBe(false);
    localStorage.removeItem(OFFICE_SITE_KEY);
    expect(officeSwitchOn('csppverify1@microsoft.com')).toBe(true);
    expect(officeSwitchOn('CSPPVerify2@Microsoft.com')).toBe(true);
    expect(officeSwitchOn('ada@microsoft.com')).toBe(false);
    expect(officeSwitchOn('csppverify1@microsoft.com.evil.example')).toBe(false);
  });
});

describe('newInOffice', () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('creates the first free "Document.docx" as an empty file in the folder, then opens it', async () => {
    const { vi } = await import('vitest');
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      const body = String(input).includes('/api/upload/file')
        ? { ok: true, file: { id: 'fil_new' } }
        : { ok: true, host_url: 'https://office.dosya.dev/api/wopi/host', access_token: 'tok', access_token_ttl: 9, mode: 'edit' };
      return new Response(JSON.stringify(body), { status: String(input).includes('/api/upload/file') ? 201 : 200, headers: { 'Content-Type': 'application/json' } });
    }));
    const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
    const { newInOffice } = await import('@/lib/office-launch');
    const taken = new Set(['Document.docx', 'Document (2).docx']);
    const id = await newInOffice(
      { app: 'word', workspaceId: 'ws_1', folderId: 'fld_1', nameTaken: async (n) => taken.has(n) },
      { win: {} as Window },
    );
    expect(id).toBe('fil_new');
    const upload = new URL(calls[0].url, 'http://api.test');
    expect(upload.pathname).toBe('/api/upload/file');
    expect(Object.fromEntries(upload.searchParams)).toEqual({
      workspace_id: 'ws_1', file_name: 'Document (3).docx', folder_id: 'fld_1', expected_version: '0',
    });
    expect(calls[0].init?.method).toBe('PUT');
    expect((calls[0].init?.body as Blob).size).toBe(0);
    expect(calls[1].url).toContain('/api/files/fil_new/wopi-launch');
    expect(submit).toHaveBeenCalledTimes(1);
    submit.mockRestore();
    vi.unstubAllGlobals();
  });

  // Files the folder holds although the listing does not name them: one made a
  // moment ago, one this person may not see. An upload that does not ask for a
  // new file would store the empty document as the next version of them.
  const ANSWERS: Record<string, object> = {
    'Document.docx': { ok: false, error: 'version_conflict', current_version: 7 },
    'Document (2).docx': { ok: false, error: 'A file with this name already exists in this folder', code: 'name_conflict' },
  };
  function serveUnlisted(answers: Record<string, object>) {
    const made: string[] = [];
    const replaced: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://api.test');
      if (url.pathname !== '/api/upload/file') {
        return new Response(JSON.stringify({ ok: true, host_url: 'https://office.dosya.dev/api/wopi/host', access_token: 'tok', access_token_ttl: 9, mode: 'edit' }), { status: 200 });
      }
      const name = url.searchParams.get('file_name')!;
      const status = (answers[name] as { status?: number } | undefined)?.status ?? 409;
      if (answers[name] && (url.searchParams.get('expected_version') === '0' || status !== 409)) return new Response(JSON.stringify(answers[name]), { status });
      (answers[name] ? replaced : made).push(name);
      return new Response(JSON.stringify({ ok: true, file: { id: 'fil_new' } }), { status: 201 });
    }));
    return { made, replaced, submit: vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {}) };
  }

  it('leaves a file it was not told about alone and takes the next name', async () => {
    const { newInOffice } = await import('@/lib/office-launch');
    const server = serveUnlisted(ANSWERS);
    const id = await newInOffice({ app: 'word', workspaceId: 'ws_1', folderId: null, nameTaken: async () => false }, { win: {} as Window });
    expect(server.replaced).toEqual([]);
    expect(server.made).toEqual(['Document (3).docx']);
    expect(id).toBe('fil_new');
    expect(server.submit).toHaveBeenCalledTimes(1);
  });

  it('any other refusal ends it: no second try, nothing opened', async () => {
    const { newInOffice } = await import('@/lib/office-launch');
    const server = serveUnlisted({ 'Document.docx': { ok: false, error: 'Storage limit reached', status: 413 } });
    await expect(newInOffice({ app: 'word', workspaceId: 'ws_1', folderId: null, nameTaken: async () => false }, { win: {} as Window }))
      .rejects.toMatchObject({ status: 413 });
    expect(server.made).toEqual([]);
    expect(server.submit).not.toHaveBeenCalled();
  });

  it('names Excel and PowerPoint files the way Office does', async () => {
    const { OFFICE_NEW_FILE, officeAppFor } = await import('@/lib/office-launch');
    expect(OFFICE_NEW_FILE.excel).toEqual({ stem: 'Book', ext: 'xlsx' });
    expect(OFFICE_NEW_FILE.powerpoint).toEqual({ stem: 'Presentation', ext: 'pptx' });
    expect(officeAppFor('old.pps')).toBe('powerpoint');
    expect(officeAppFor('letter.dotx')).toBe('word');
  });
});

describe('legacy formats', () => {
  it('open in the viewer, so a converted copy is made only from Office Edit button', async () => {
    const { isLegacyOfficeFormat } = await import('@/lib/office-launch');
    expect(isLegacyOfficeFormat('Old.DOC')).toBe(true);
    expect(isLegacyOfficeFormat('data.csv')).toBe(true);
    expect(isLegacyOfficeFormat('New.docx')).toBe(false);
  });
});
