import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { RemoteDownloadLimitRow, RemoteDownloadLimitStrip, freesIn, limitState } from './remote-download-limit';
import type { RemoteDownloadLimit } from '@/stores/remote-downloads';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
});

function render(node: React.ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => { root!.render(createElement(MemoryRouter, null, node)); });
  return container;
}

const limit = (over: Partial<RemoteDownloadLimit> = {}): RemoteDownloadLimit =>
  ({ scope: 'account', used: 312, max: 1000, frees_at: null, ...over });

describe('limitState', () => {
  it('is ok below 80 %, near from 80 %, reached at the whole allowance', () => {
    expect(limitState(limit({ used: 312 }))).toBe('ok');
    expect(limitState(limit({ used: 799 }))).toBe('ok');
    expect(limitState(limit({ used: 800 }))).toBe('near');
    expect(limitState(limit({ used: 1000 }))).toBe('reached');
    expect(limitState(limit({ used: 0, max: 0 }))).toBe('reached');
  });
});

describe('freesIn', () => {
  it('reads the server time against now, and is null when past or unknown', () => {
    const now = 1_800_000_000_000;
    expect(freesIn(limit({ frees_at: 1_800_000_000 + 7_800 }), now)).toMatch(/2/);
    expect(freesIn(limit({ frees_at: 1_800_000_000 - 5 }), now)).toBeNull();
    expect(freesIn(limit({ frees_at: null }), now)).toBeNull();
  });
});

describe('RemoteDownloadLimitStrip', () => {
  it('shows the figure and the bar when there is room', () => {
    const c = render(<RemoteDownloadLimitStrip limit={limit()} />);
    const strip = c.querySelector('[data-testid="remote-download-limit"]')!;
    expect(strip.getAttribute('data-state')).toBe('ok');
    expect(strip.textContent).toContain('312');
    expect(strip.textContent).toContain('1,000');
    expect(strip.textContent).toContain('in the last 24 hours');
    expect(strip.textContent).not.toContain('Upgrade');
  });

  it('offers an upgrade on a Free workspace', () => {
    const c = render(<RemoteDownloadLimitStrip limit={limit({ scope: 'workspace', used: 4, max: 20 })} />);
    const link = c.querySelector('a[href="/billing"]');
    expect(link?.textContent).toContain('Upgrade');
  });

  it('warns from 80 %', () => {
    const c = render(<RemoteDownloadLimitStrip limit={limit({ used: 860 })} />);
    const strip = c.querySelector('[data-testid="remote-download-limit"]')!;
    expect(strip.getAttribute('data-state')).toBe('near');
    expect(strip.textContent).toContain('Nearly at your daily limit');
  });

  it('says the limit is reached and when the next slot frees up', () => {
    const freesAt = Math.floor(Date.now() / 1000) + 2 * 3600 + 600;
    const c = render(<RemoteDownloadLimitStrip limit={limit({ used: 1000, frees_at: freesAt })} />);
    const strip = c.querySelector('[data-testid="remote-download-limit"]')!;
    expect(strip.getAttribute('data-state')).toBe('reached');
    expect(strip.textContent).toContain('Daily limit reached');
    expect(strip.textContent).toMatch(/frees up in .*2/);
  });
});

describe('RemoteDownloadLimitRow', () => {
  it('is one slim row with the figure, red once reached', () => {
    let c = render(<RemoteDownloadLimitRow limit={limit()} />);
    expect(c.querySelector('[data-state="ok"]')?.textContent).toContain('312');
    act(() => root!.unmount()); container?.remove();
    c = render(<RemoteDownloadLimitRow limit={limit({ used: 1000 })} />);
    expect(c.querySelector('[data-state="reached"]')?.textContent).toContain('Daily limit reached');
  });
});
