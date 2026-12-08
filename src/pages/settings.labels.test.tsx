import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

/**
 * Every control in a Settings row used to be unlabelled: the row's title and
 * description were plain paragraphs next to an input, switch or select. The
 * row now generates ids and hands them to its control, so the title names it
 * and the description describes it.
 */

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { SecuritySection, WorkspaceInfoSection } = await import('./settings');
type WsData = Parameters<typeof SecuritySection>[0]['data'];
type WsSettings = NonNullable<WsData['settings']>;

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
  apiMock.mockReset();
});

const settings: WsSettings = {
  max_file_size_gb: null, max_storage_per_member_gb: null, max_total_storage_gb: null, max_concurrent_uploads: null,
  allowed_extensions: null, blocked_extensions: null, ip_allowlist: null, ip_blocklist: null,
  country_allowlist: null, country_blocklist: null, allowed_email_domains: null, available_regions: null,
  session_timeout_minutes: 30, download_rate_limit: null, disable_share_links: 1, force_share_password: 0,
  share_max_expiry_days: null, default_share_expiry_days: 30, require_2fa: 0, disable_password_login: 0,
  record_upload_origin: 1, notify_on_upload: 0, auto_share_link: 0, download_tracking: 0,
};

const wsData: WsData = {
  workspace: {
    id: 'ws1', name: 'W', icon_initials: 'W', icon_color: '#000', icon_image_url: null,
    default_region: 'auto', plan: 'pro',
  },
  settings, is_owner: true, plan: 'pro', roles: [], permissions: {},
};

async function render(ui: React.ReactNode) {
  apiMock.mockResolvedValue({ ok: true, user_id: 'u1', role_id: 'r', role_name: 'Owner', is_builtin: true, root_folder_id: null, root_folder_name: null, permissions: { manage_settings: true } });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<QueryClientProvider client={qc}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>);
    await Promise.resolve();
  });
}

const textOf = (ids: string | null) => (ids ?? '').split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? '').join(' ');

/** Each row's title paragraph and the form controls inside the row. */
function rows() {
  return [...container!.querySelectorAll('div.py-4')].map((row) => ({
    title: row.querySelector('p.text-sm.font-medium')!,
    desc: row.querySelector('p.text-xs')!,
    // Not the hidden input a select keeps for form submission.
    controls: [...row.querySelectorAll('input:not([type=file]):not([aria-hidden=true]):not([tabindex="-1"]), [role=switch], [role=combobox]')],
  })).filter((r) => r.title && r.controls.length > 0);
}

describe('Settings rows label their controls', () => {
  it('workspace name and icon initials are named by their row titles', async () => {
    await render(<WorkspaceInfoSection data={wsData} wsId="ws1" onSaved={() => {}} />);
    const found = rows();
    expect(found.map((r) => r.title.textContent)).toEqual(['Workspace name', 'Workspace icon']);
    for (const r of found) {
      const control = r.controls[0];
      expect(textOf(control.getAttribute('aria-labelledby'))).toBe(r.title.textContent);
      expect(textOf(control.getAttribute('aria-describedby'))).toBe(r.desc.textContent);
    }
  });

  it('every security toggle, select and input is named and described by its row', async () => {
    await render(<SecuritySection data={wsData} wsId="ws1" onSaved={() => {}} />);
    const found = rows();
    // Toggles, the three expiry/timeout selects and the download rate limit.
    expect(found.length).toBeGreaterThanOrEqual(8);
    for (const r of found) {
      for (const control of r.controls) {
        expect(textOf(control.getAttribute('aria-labelledby')), r.title.textContent ?? '').toBe(r.title.textContent);
        expect(textOf(control.getAttribute('aria-describedby'))).toBe(r.desc.textContent);
      }
    }
    expect(found.some((r) => r.title.textContent === 'Session timeout' && r.controls[0].getAttribute('role') === 'combobox')).toBe(true);
  });

  it('the security toggles are switches that report their state', async () => {
    await render(<SecuritySection data={wsData} wsId="ws1" onSaved={() => {}} />);
    const switches = [...container!.querySelectorAll('[role=switch]')];
    expect(switches.length).toBeGreaterThan(0);
    const shareLinks = switches.find((s) => textOf(s.getAttribute('aria-labelledby')) === 'Disable public share links')!;
    expect(shareLinks.getAttribute('aria-checked')).toBe('true');
    const force = switches.find((s) => textOf(s.getAttribute('aria-labelledby')).includes('password'))!;
    expect(force.getAttribute('aria-checked')).toBe('false');
  });

  it('each access-list "Manage" button says which list it manages', async () => {
    await render(<SecuritySection data={wsData} wsId="ws1" onSaved={() => {}} />);
    const manage = [...container!.querySelectorAll('button')].filter((b) => b.textContent === 'Manage');
    expect(manage.length).toBeGreaterThan(0);
    const names = manage.map((b) => textOf(b.getAttribute('aria-labelledby')));
    for (const n of names) expect(n.startsWith('Manage ')).toBe(true);
    expect(new Set(names).size).toBe(names.length);
  });
});
