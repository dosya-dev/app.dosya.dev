import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { LiveAnnouncer } from './live-announcer';
import { announce, resetAnnouncements } from '@/lib/announce';
import { toast } from '@/lib/toast';
import { inertOutside } from '@/lib/use-dialog';
import { axeViolations } from '../../../tests/helpers/axe';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  document.documentElement.lang = 'en'; // the app's I18nProvider sets it; this test renders without one
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  document.getElementById('toast-root')?.remove();
  resetAnnouncements();
});

async function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<main><LiveAnnouncer /></main>); });
}
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

describe('LiveAnnouncer', () => {
  it('renders a polite and an assertive region, empty, from the first render', async () => {
    await mount();
    const polite = container!.querySelector('[data-testid=live-announcer]')!;
    const assertive = container!.querySelector('[data-testid=live-announcer-assertive]')!;
    expect(polite.getAttribute('role')).toBe('status');
    expect(polite.getAttribute('aria-live')).toBe('polite');
    expect(assertive.getAttribute('role')).toBe('alert');
    expect(assertive.getAttribute('aria-live')).toBe('assertive');
    expect(polite.textContent).toBe('');
    expect(assertive.textContent).toBe('');
  });

  it('puts each message in its own region', async () => {
    await mount();
    act(() => { announce('2 uploaded, 0 failed'); announce('Upload failed', 'assertive'); });
    await wait(80);
    expect(container!.querySelector('[data-testid=live-announcer]')!.textContent).toBe('2 uploaded, 0 failed');
    expect(container!.querySelector('[data-testid=live-announcer-assertive]')!.textContent).toBe('Upload failed');
  });

  it('reads toasts out: success politely, errors assertively, and the toast host passes axe', async () => {
    await mount();
    act(() => { toast.success('Folder created', 'Assets'); toast.error('Upload failed', 'Disk full', { action: { label: 'Report', onClick: () => {} } }); });
    await wait(80);
    expect(container!.querySelector('[data-testid=live-announcer]')!.textContent).toBe('Folder created. Assets');
    expect(container!.querySelector('[data-testid=live-announcer-assertive]')!.textContent).toBe('Upload failed. Disk full');
    const host = document.getElementById('toast-root')!;
    expect(host.querySelectorAll('.dosya-toast__close').length).toBe(2);
    expect(await axeViolations()).toEqual([]);
  });

  it('stays live while a dialog makes the rest of the page inert', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root!.render(<><LiveAnnouncer /><div id="app"><main><div role="dialog" id="panel" /></main></div></>); });
    const undo = inertOutside(document.getElementById('panel')!);
    expect(document.querySelectorAll('[data-live-announcer][inert]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-live-announcer]')).toHaveLength(2);
    undo();
  });
});
