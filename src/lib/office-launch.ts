import { api } from '@/api/client';
import { currentLocale } from '@/lib/i18n';

// Hand-off from the web app to the Microsoft 365 host page at office.dosya.dev.
//
// Microsoft's CSPP UI guidelines (binding branding terms): the entry point
// names the app ("Open in Microsoft Word for the web"), uses Microsoft's own
// app icon, and opens the app immediately in its own tab with no screen in
// between. openInOffice() does that from the click itself; pages/office.tsx
// is only the HostEditUrl/HostViewUrl target Office sends people back to.

export type OfficeApp = 'word' | 'excel' | 'powerpoint';

/** Product names: never translated. */
export const OFFICE_APP_NAMES: Record<OfficeApp, string> = {
  word: 'Microsoft Word',
  excel: 'Microsoft Excel',
  powerpoint: 'Microsoft PowerPoint',
};

/** Microsoft-provided Fluent UI app icons, vendored in public/microsoft/. */
export const OFFICE_APP_ICONS: Record<OfficeApp, string> = {
  word: '/microsoft/word.svg',
  excel: '/microsoft/excel.svg',
  powerpoint: '/microsoft/powerpoint.svg',
};

// Keep in sync with WOPI_EDIT_EXTENSIONS + WOPI_VIEW_EXTENSIONS in
// apps/api/src/lib/wopi/access.ts. The validator's .wopitest/.wopitestx files
// open through the Word entry.
const EXT_APP: Record<string, OfficeApp> = {
  docx: 'word', doc: 'word', docm: 'word', odt: 'word', rtf: 'word', wopitest: 'word', wopitestx: 'word',
  xlsx: 'excel', xls: 'excel', xlsm: 'excel', xlsb: 'excel', ods: 'excel', csv: 'excel',
  pptx: 'powerpoint', ppt: 'powerpoint', pptm: 'powerpoint', ppsx: 'powerpoint', odp: 'powerpoint',
};

/** Which Office app opens this file in Microsoft 365 for the web, if any. */
export function officeAppFor(name: string): OfficeApp | null {
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  return EXT_APP[ext] ?? null;
}

export interface LaunchResponse {
  ok: boolean;
  host_url: string;
  access_token: string;
  access_token_ttl: number;
  mode: 'edit' | 'view';
}

/** Office wants a language-region tag (UI_LLCC). */
export function officeUiLocale(locale: string, browser: string | undefined): string {
  const base = locale.split('-')[0];
  if (browser && browser.split('-')[0].toLowerCase() === base && /^[a-z]{2,3}-[A-Za-z0-9]{2,4}$/.test(browser)) return browser;
  const mapped: Record<string, string> = { 'zh-Hans': 'zh-CN', 'zh-Hant': 'zh-TW', 'es-419': 'es-MX', en: 'en-US' };
  return mapped[locale] ?? locale;
}

export function postToHost(res: LaunchResponse, search: URLSearchParams, doc: Document = document): HTMLFormElement {
  const url = new URL(res.host_url);
  for (const [k, v] of search) if (/^wd/i.test(k)) url.searchParams.set(k, v);
  const form = doc.createElement('form');
  form.method = 'POST';
  form.action = url.toString();
  const fields: Record<string, string> = {
    access_token: res.access_token,
    access_token_ttl: String(res.access_token_ttl),
    action: res.mode,
    ui: officeUiLocale(currentLocale(), typeof navigator !== 'undefined' ? navigator.language : undefined),
  };
  for (const [name, value] of Object.entries(fields)) {
    const input = doc.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.appendChild(input);
  }
  doc.body.appendChild(form);
  return form;
}

/**
 * Opens the file in Microsoft 365 for the web in a new tab, straight from the
 * click. The tab is opened synchronously (a window opened after an await is a
 * blocked popup), then the token is minted and form-POSTed into it, so the
 * user sees Office load and never an intermediate page. Rejects with the API
 * error after closing the tab when the file cannot be opened.
 */
export async function openInOffice(fileId: string, opts: { win?: Window; doc?: Document } = {}): Promise<void> {
  const target = `office_${fileId}_${Date.now()}`;
  const win = opts.win ?? window.open('', target);
  try {
    const res = await api<LaunchResponse>(`/api/files/${fileId}/wopi-launch`, {
      method: 'POST',
      body: JSON.stringify({ action: 'edit' }),
    });
    const form = postToHost(res, new URLSearchParams(), opts.doc);
    if (win && !opts.win) form.target = target;
    form.submit();
    form.remove();
  } catch (e) {
    if (win && !opts.win) win.close();
    throw e;
  }
}
