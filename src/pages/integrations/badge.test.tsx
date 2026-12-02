import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { badgeSnippet } from '@/lib/integrations';

const { default: BadgeSetup } = await import('./badge');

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
});

async function render() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<MemoryRouter><BadgeSetup /></MemoryRouter>);
    await Promise.resolve();
  });
  return container;
}

const code = (c: HTMLElement) => c.querySelector('pre')?.textContent ?? '';
const previews = (c: HTMLElement) => [...c.querySelectorAll('figure img')].map((i) => i.getAttribute('src'));

describe('BadgeSetup', () => {
  it('starts on Auto: the snippet switches with the theme and each ground gets its own file', async () => {
    const c = await render();
    expect(code(c)).toBe(badgeSnippet('auto'));
    expect(previews(c)).toEqual(['/badges/backed-up-with.svg', '/badges/backed-up-with-dark.svg']);
    const radios = [...c.querySelectorAll<HTMLInputElement>('input[type=radio]')];
    expect(radios.map((r) => r.value)).toEqual(['auto', 'light', 'dark']);
    expect(radios[0].checked).toBe(true);
  });

  it('picking Dark shows the dark file on both grounds and a plain image snippet', async () => {
    const c = await render();
    const dark = c.querySelector<HTMLInputElement>('input[value=dark]')!;
    await act(async () => { dark.click(); });
    expect(code(c)).toBe(badgeSnippet('dark'));
    expect(previews(c)).toEqual(['/badges/backed-up-with-dark.svg', '/badges/backed-up-with-dark.svg']);
  });

  it('switches the instructions per website builder', async () => {
    const c = await render();
    const tabs = [...c.querySelectorAll<HTMLButtonElement>('[role=tab]')];
    expect(tabs.map((t) => t.textContent)).toEqual(['WordPress', 'Squarespace', 'Wix', 'Webflow', 'Shopify', 'Any HTML site']);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(c.querySelector('[role=tabpanel]')!.textContent).toContain('Custom HTML');
    await act(async () => { tabs[5].click(); });
    expect(tabs[5].getAttribute('aria-selected')).toBe('true');
    const panel = c.querySelector('[role=tabpanel]')!;
    expect(panel.querySelector('code')?.textContent).toBe('</footer>');
    expect(panel.textContent).not.toContain('{emphasis1}');
  });

  it('points people without backups yet at the WordPress setup', async () => {
    const c = await render();
    const link = c.querySelector<HTMLAnchorElement>('a[href="/integrations/wordpress"]');
    expect(link?.textContent).toBe('Back up a WordPress site');
  });
});
