import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import DmcaCounterReturnPage from './dmca-counter-return';

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

const realLocation = window.location;
let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  Object.defineProperty(window, 'location', { value: realLocation, configurable: true });
});

/** Where the browser is sent when the app opens `path`. */
async function leadsTo(path: string) {
  const replace = vi.fn();
  Object.defineProperty(window, 'location', { value: { ...realLocation, hostname: 'app.dosya.dev', replace }, configurable: true });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<MemoryRouter initialEntries={[path]}><DmcaCounterReturnPage /></MemoryRouter>); });
  expect(replace).toHaveBeenCalledTimes(1);
  return replace.mock.calls[0][0] as string;
}

describe('the way back to the counter-notice form', () => {
  it('opens the form on dosya.dev with the notice it was left with', async () => {
    expect(await leadsTo('/dmca/counter?notice=dmca_abc123')).toBe('https://dosya.dev/dmca/counter/?notice=dmca_abc123');
  });

  it('opens an empty form when there was no notice', async () => {
    expect(await leadsTo('/dmca/counter')).toBe('https://dosya.dev/dmca/counter/');
  });

  it('leads nowhere else, whatever the link says', async () => {
    expect(await leadsTo('/dmca/counter?notice=//evil.example/%23a%26b&next=https://evil.example')).toBe('https://dosya.dev/dmca/counter/?notice=%2F%2Fevil.example%2F%23a%26b');
  });

  it('lives inside the signed-in layout, so a signed-out visitor goes through login first', () => {
    const router = readFileSync(resolve(__dirname, '../router.tsx'), 'utf8');
    const route = router.indexOf("{ path: '/dmca/counter', element: <DmcaCounterReturnPage /> }");
    expect(route).toBeGreaterThan(router.indexOf('element: <><DashboardLayout /><IdleWarning /></>'));
    expect(route).toBeLessThan(router.indexOf("{ path: '/login', element: <LoginPage /> }"));
  });
});
