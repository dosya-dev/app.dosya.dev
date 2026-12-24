import { api, apiErrorBody } from '@/api/client';
import { currentLocale } from '@/lib/i18n';
import { isNameConflict } from '@/lib/name-conflict';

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
  docx: 'word', doc: 'word', docm: 'word', odt: 'word', rtf: 'word', dot: 'word', dotm: 'word', dotx: 'word',
  wopitest: 'word', wopitestx: 'word',
  xlsx: 'excel', xls: 'excel', xlsm: 'excel', xlsb: 'excel', ods: 'excel', csv: 'excel',
  pptx: 'powerpoint', ppt: 'powerpoint', pptm: 'powerpoint', ppsx: 'powerpoint', odp: 'powerpoint',
  pps: 'powerpoint', ppsm: 'powerpoint', pot: 'powerpoint', potm: 'powerpoint', potx: 'powerpoint',
};

/**
 * A new document's file: the extension Office creates for the app, and the
 * name Office itself gives a new one (product UI wording, like the app names).
 */
export const OFFICE_NEW_FILE: Record<OfficeApp, { stem: string; ext: string }> = {
  word: { stem: 'Document', ext: 'docx' },
  excel: { stem: 'Book', ext: 'xlsx' },
  powerpoint: { stem: 'Presentation', ext: 'pptx' },
};

/**
 * Legacy formats Office edits by converting to a modern copy. They open in
 * the viewer; Office's own Edit button (HostEditUrl) starts the conversion,
 * so a copy is only ever made when the user asks to edit. Keep in sync with
 * WOPI_CONVERT_EXTENSIONS in apps/api/src/lib/wopi/access.ts.
 */
const CONVERT_EXTS = new Set(['doc', 'xls', 'ppt', 'pps', 'csv']);

export function isLegacyOfficeFormat(name: string): boolean {
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  return CONVERT_EXTS.has(ext);
}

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
export async function openInOffice(
  fileId: string,
  opts: { win?: Window; doc?: Document; action?: 'edit' | 'view' } = {},
): Promise<void> {
  const target = `office_${fileId}_${Date.now()}`;
  const win = opts.win ?? window.open('', target);
  try {
    await launchInto(fileId, win && !opts.win ? target : null, opts.doc, opts.action ?? 'edit');
  } catch (e) {
    if (win && !opts.win) win.close();
    throw e;
  }
}

/**
 * The tester switch, localStorage `dosya.office.site`, while Microsoft 365
 * for the web is in testing. The Office buttons and menu items show only when
 * it is set (and the account has the feature):
 *   "on"   - show them, open Office through the production domain
 *   "test" - show them, open Office through the WOPI test site
 *            (office-test.dosya.dev, Microsoft's test environment)
 * The API ignores "test" when no test site is configured.
 */
export const OFFICE_SITE_KEY = 'dosya.office.site';

function officeSwitch(): string | null {
  try {
    return localStorage.getItem(OFFICE_SITE_KEY);
  } catch {
    return null;
  }
}

export function officeSite(): 'test' | undefined {
  return officeSwitch() === 'test' ? 'test' : undefined;
}

/** Microsoft's CSPP verification accounts see the entry points without the switch. */
const CSPP_VERIFY_EMAIL = /^csppverify\d+@microsoft\.com$/i;

/** Whether the Office entry points show: the tester switch, or a Microsoft verification account. */
export function officeSwitchOn(email?: string | null): boolean {
  if (email && CSPP_VERIFY_EMAIL.test(email.trim())) return true;
  const v = officeSwitch();
  return v === 'on' || v === 'test';
}

async function launchInto(fileId: string, target: string | null, doc?: Document, action: 'edit' | 'view' = 'edit'): Promise<void> {
  const res = await api<LaunchResponse>(`/api/files/${encodeURIComponent(fileId)}/wopi-launch`, {
    method: 'POST',
    body: JSON.stringify({ action, site: officeSite() }),
  });
  const form = postToHost(res, new URLSearchParams(), doc);
  if (target) form.target = target;
  form.submit();
  form.remove();
}

export interface NewInOfficeInput {
  app: OfficeApp;
  workspaceId: string;
  /** null = workspace root. */
  folderId: string | null;
  /** Whether a name is already used in the folder (lib/new-file folderHasName). */
  nameTaken: (name: string) => Promise<boolean>;
}

/** Creates the empty file. Null when the name is in use after all, by a file the listing did not show. */
async function createEmpty(input: NewInOfficeInput, name: string): Promise<string | null> {
  const q = new URLSearchParams({ workspace_id: input.workspaceId, file_name: name, expected_version: '0' });
  if (input.folderId) q.set('folder_id', input.folderId);
  try {
    const created = await api<{ ok: boolean; file?: { id: string } }>(`/api/upload/file?${q}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: new Blob([]),
    });
    if (!created.file?.id) throw new Error('No file');
    return created.file.id;
  } catch (e) {
    if (isNameConflict(apiErrorBody(e))) return null;
    throw e;
  }
}

/**
 * "New in Microsoft Word for the web" (or Excel, PowerPoint): opens the app
 * in a new tab straight from the click, as the CSPP UI guidelines require
 * (no dialog in between). An empty "Document.docx" ("Document (2).docx", ...)
 * is created in the folder and opened; the host page sees a zero-byte file
 * and runs Office's `editnew` action, which fills it from a blank template.
 * The user names it in Office (RenameFile). Answers the new file's id.
 */
export async function newInOffice(input: NewInOfficeInput, opts: { win?: Window } = {}): Promise<string> {
  const target = `office_new_${Date.now()}`;
  const win = opts.win ?? window.open('', target);
  try {
    const { stem, ext } = OFFICE_NEW_FILE[input.app];
    let id: string | null = null;
    for (let n = 1; n <= 50 && !id; n++) {
      const candidate = n === 1 ? `${stem}.${ext}` : `${stem} (${n}).${ext}`;
      if (!(await input.nameTaken(candidate))) id = await createEmpty(input, candidate);
    }
    id ??= await createEmpty(input, `${stem} ${Date.now()}.${ext}`);
    if (!id) throw new Error('No file');
    await launchInto(id, win && !opts.win ? target : null);
    return id;
  } catch (e) {
    if (win && !opts.win) win.close();
    throw e;
  }
}
