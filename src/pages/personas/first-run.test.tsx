import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const { FirstRun } = await import('./first-run');
const { I18nProvider, loadMessages } = await import('@/lib/i18n');
type Locale = import('@/i18n/locales').Locale;

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

const H1 = 'Know who’s in your photos, and keep it to yourself';
const INTRO = 'Personas groups photos of the same person so you can name them once and find every photo of them. Faces are read on your own device and locked with your Vault, so we never see who they are.';
const EXPLAINERS = ['Read on your device, not on ours', 'Only you hold the key'];
const PRIVATE = [
  'Your browser finds the faces and groups them. Only a locked result reaches our servers. Vault, hidden and locked photos are left out.',
  'The names you give and who’s in which photo are sealed with your Vault passphrase. Your other devices open them with the same key. Nobody can reset it, not even us.',
];

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let where = '';
function Where() { where = useLocation().pathname; return null; }

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  document.body.innerHTML = '';
});
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });

type State = 'off' | 'needs_identity' | 'needs_unlock' | 'loading';

async function mount(state: State, opts: { locale?: Locale; base?: string } = {}) {
  const locale = opts.locale ?? 'en';
  const messages = locale === 'en' ? undefined : await loadMessages(locale);
  const base = opts.base ?? '/album/people';
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <I18nProvider initial={locale} initialMessages={messages}>
        <MemoryRouter initialEntries={[base]}>
          <Where />
          <Routes>
            <Route path={base} element={<FirstRun state={state} base={base} />} />
            <Route path="*" element={null} />
          </Routes>
        </MemoryRouter>
      </I18nProvider>,
    );
  });
}

const text = () => document.body.textContent ?? '';
const h2s = () => [...container!.querySelectorAll('h2')].map((h) => h.textContent);
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);

describe('FirstRun, the onboarding', () => {
  it.each(['loading', 'off', 'needs_identity', 'needs_unlock'] as const)('shows only the hero and the two explainers for %s: no step, no form', async (state) => {
    await mount(state);
    expect(container!.querySelector('h1')!.textContent).toBe(H1);
    expect(text()).toContain(INTRO);
    expect(h2s()).toEqual(EXPLAINERS);
    for (const line of PRIVATE) expect(text()).toContain(line);
    expect(container!.querySelector('[data-personas-step], input, [role="status"]')).toBeNull();
    expect(button('Start reading on this device')).toBeUndefined();
  });

  it('lays out the hero: badge, main button, the two-step line only before a Vault exists', async () => {
    await mount('needs_identity');
    expect(text()).toContain('Private to you');
    expect(button('Set up Vault passphrase')).toBeTruthy();
    expect(text()).toContain('Two steps: choose a passphrase, then save your recovery key.');
    for (const label of ['This device finds faces', 'What dosya stores', 'No faces, no names', 'Your Vault passphrase', 'Unlocks your people', 'Names only open with your key']) {
      expect(text()).toContain(label);
    }
    // The art panels are decoration.
    expect(container!.querySelectorAll('[aria-hidden="true"][data-personas-hero-art]').length).toBe(1);
  });

  it.each([
    ['loading', 'Get started'],
    ['off', 'Get started'],
    ['needs_unlock', 'Unlock your Vault'],
  ] as const)('labels the main button for %s and leaves out the two-step line', async (state, label) => {
    await mount(state);
    expect(container!.querySelector('[data-personas-continue]')!.textContent).toBe(label);
    expect(text()).not.toContain('Two steps');
  });

  it.each([
    ['/album/people', 'needs_identity', 'Set up Vault passphrase'],
    ['/personas', 'off', 'Get started'],
  ] as const)('on %s the main button opens <base>/setup', async (base, state, label) => {
    await mount(state, { base });
    await act(async () => { button(label)!.click(); });
    expect(where).toBe(`${base}/setup`);
  });

  it('links to how Personas protects privacy', async () => {
    await mount('off');
    const link = container!.querySelector<HTMLAnchorElement>('a[href="https://dosya.dev/biometric-data-policy/"]')!;
    expect(link.textContent).toBe('How Personas protects your privacy');
    expect(link.getAttribute('target')).toBe('_blank');
  });

  it('has no consent, region, owner, plan or policy text', async () => {
    await mount('off');
    expect(text()).not.toMatch(/agree|region|owner|plan|policy|Keep it off|European|Illinois|Cloudflare/i);
    expect(container!.querySelector('input[type="checkbox"], [role="checkbox"]')).toBeNull();
  });

  it('uses the Personas portraits for every face', async () => {
    await mount('off');
    const faces = [...container!.querySelectorAll<HTMLImageElement>('img')];
    expect(faces.length).toBeGreaterThan(0);
    for (const img of faces) expect(img.getAttribute('src')).toMatch(/^\/personas\/(sam|taylor|alex|jordan|morgan)\.svg$/);
    expect(new Set(faces.map((f) => f.dataset.personasFace))).toEqual(new Set(['sam', 'taylor', 'alex', 'jordan', 'morgan']));
  });

  it.each([
    ['en', ['Emma', 'James', 'Olivia']],
    ['tr', ['Ayşe', 'Mehmet', 'Elif']],
    ['de', ['Anna', 'Lukas', 'Mia']],
  ] as const)('names the sample people from the %s catalog', async (locale, names) => {
    await mount('off', { locale });
    const chips = [...container!.querySelectorAll('[data-personas-named] li')];
    expect(chips.map((c) => c.textContent)).toEqual(names);
    expect(chips.map((c) => c.querySelector('img')!.dataset.personasFace)).toEqual(['taylor', 'morgan', 'jordan']);
  });

  it('has no Not now button and stores nothing', async () => {
    await mount('needs_identity');
    expect(button('Not now')).toBeUndefined();
    expect(container!.querySelectorAll('button').length).toBe(1);
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('badges both explainer cards as end-to-end encrypted and says face data only leaves this device encrypted', async () => {
    await mount('off');
    const badges = [...container!.querySelectorAll('[data-personas-e2ee-badge]')];
    expect(badges.map((b) => b.textContent)).toEqual(['End-to-end encrypted', 'End-to-end encrypted']);
    // Real text on the art, not hidden from screen readers.
    for (const b of badges) expect(b.closest('[aria-hidden="true"]')).toBeNull();
    expect(badges[0].className).toContain('start-3');
    expect(text()).toContain('Face data never leaves this device unencrypted. Only you can read it.');
  });
});
