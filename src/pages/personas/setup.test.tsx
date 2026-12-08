import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

vi.mock('@/lib/personas-device/engine-host', () => import('@/lib/personas-device/__fixtures__/fake-host'));
const { fakeHost, READY } = await import('@/lib/personas-device/__fixtures__/fake-host');
const { PersonasSetup } = await import('./setup');
const { useE2ee } = await import('@/stores/e2ee');
const { useWorkspace } = await import('@/stores/workspace');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

const SETUP_LINE = 'Personas uses your Vault passphrase to protect your people. Set it up to continue.';
const UNLOCK_LINE = 'Unlock with your Vault passphrase to open your people on this browser.';

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const initialE2ee = useE2ee.getState();
let where = '';
function Where() { where = useLocation().pathname; return null; }

beforeEach(() => {
  fakeHost.reset({ state: 'off' });
  useWorkspace.setState({ activeId: 'ws1' });
  useE2ee.setState({ status: 'locked', hasIdentity: null, error: null, errorKey: null, busy: false, recoveryKeyOnce: null });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  useE2ee.setState(initialE2ee, true);
  document.body.innerHTML = '';
});

const flush = async () => { await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); }); };

async function mount(base = '/album/people') {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[base, `${base}/setup`]} initialIndex={1}>
        <Where />
        <Routes>
          <Route path={`${base}/setup`} element={<PersonasSetup base={base} />} />
          <Route path={base} element={<p>people grid</p>} />
        </Routes>
      </MemoryRouter>,
    );
  });
  await flush();
}

const text = () => document.body.textContent ?? '';
const step = () => container!.querySelector<HTMLElement>('[data-personas-step]')!;
const h1 = () => container!.querySelector('h1')?.textContent;
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => { set.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); });
}

describe('Personas setup page', () => {
  it('waits for the engine with a small loading indicator', async () => {
    fakeHost.set({ status: null });
    await mount();
    expect(h1()).toBe('Get started');
    expect(step().dataset.personasStep).toBe('loading');
    expect(step().querySelector('[role="status"]')).toBeTruthy();
    expect(step().querySelector('button, input')).toBeNull();
  });

  it('links back to the onboarding', async () => {
    await mount('/personas');
    const back = [...container!.querySelectorAll('a')].find((a) => a.textContent === 'Go back')!;
    expect(back.getAttribute('href')).toBe('/personas');
  });

  it('off: starts reading on the click, then goes to the people grid', async () => {
    await mount();
    expect(h1()).toBe('Get started');
    expect(step().querySelector('input')).toBeNull();
    await act(async () => { button('Start reading on this device')!.click(); });
    await flush();
    expect(fakeHost.engine.turnOn).toHaveBeenCalledTimes(1);
    expect(where).toBe('/album/people');
    expect(text()).toContain('people grid');
  });

  it('off: says so when starting fails, and lets the user try again', async () => {
    fakeHost.engine.turnOn.mockRejectedValueOnce(new Error('offline'));
    await mount();
    await act(async () => { button('Start reading on this device')!.click(); });
    await flush();
    expect(container!.querySelector('[role="alert"]')!.textContent).toBe('Something went wrong. Try again.');
    expect(button('Start reading on this device')!.disabled).toBe(false);
  });

  it('redirects a direct visit to the people grid when Personas is ready', async () => {
    fakeHost.set({ status: READY });
    await mount('/personas');
    expect(where).toBe('/personas');
    expect(container!.querySelector('[data-personas-setup]')).toBeNull();
  });

  it('shows the error with a retry when Personas can not be loaded', async () => {
    fakeHost.set({ status: null, error: new Error('x') });
    await mount();
    expect(text()).toContain('Personas could not be loaded.');
    await act(async () => { button('Try again')!.click(); });
    expect(fakeHost.refresh).toHaveBeenCalled();
  });

  it('keeps no seen flag: nothing is written to storage', async () => {
    localStorage.clear();
    fakeHost.set({ status: { state: 'needs_identity' } });
    await mount();
    expect(localStorage.length).toBe(0);
  });
});

describe('Personas setup page, no Vault yet', () => {
  it('shows the Vault setup, opens Personas with the new identity and shows the recovery key before going to the grid', async () => {
    fakeHost.set({ status: { state: 'needs_identity' } });
    fakeHost.unlockPersonas.mockImplementation(async () => { fakeHost.set({ status: READY }); });
    useE2ee.setState({
      hasIdentity: false,
      setup: vi.fn(async () => { useE2ee.setState({ status: 'unlocked', hasIdentity: true, recoveryKeyOnce: 'abcd-efgh' }); }),
    });
    await mount();
    expect(h1()).toBe('Set your Vault passphrase');
    expect(step().textContent).toContain(SETUP_LINE);
    expect(step().querySelectorAll('input[type="password"]').length).toBe(2);
    expect(button('Start reading on this device')).toBeUndefined();
    const [pass, confirm] = [...container!.querySelectorAll<HTMLInputElement>('input[type="password"]')];
    type(pass, 'correct horse battery');
    type(confirm, 'correct horse battery');
    await act(async () => { button('Set up')!.click(); });
    await flush();
    expect(useE2ee.getState().setup).toHaveBeenCalledWith('correct horse battery');
    expect(fakeHost.unlockPersonas).toHaveBeenCalledWith('ws1');
    // Ready, but the one-time recovery key is on screen: stay until it is dismissed.
    expect(text()).toContain('abcd-efgh');
    expect(where).toBe('/album/people/setup');
    act(() => useE2ee.setState({ recoveryKeyOnce: null }));
    await flush();
    expect(where).toBe('/album/people');
  });
});

describe('Personas setup page, Vault locked', () => {
  it('asks for the Vault passphrase (or recovery key) and opens Personas after the unlock', async () => {
    fakeHost.set({ status: { state: 'needs_unlock' } });
    useE2ee.setState({
      hasIdentity: true,
      unlock: vi.fn(async () => { useE2ee.setState({ status: 'unlocked' }); }),
    });
    await mount();
    expect(h1()).toBe('Unlock your Vault');
    expect(step().textContent).toContain(UNLOCK_LINE);
    expect(button('Start reading on this device')).toBeUndefined();
    expect(button('Use recovery key')).toBeTruthy();
    const pass = container!.querySelector<HTMLInputElement>('input[type="password"]')!;
    type(pass, 'my passphrase');
    await act(async () => { button('Unlock')!.click(); });
    await flush();
    expect(useE2ee.getState().unlock).toHaveBeenCalledWith('my passphrase');
    expect(fakeHost.unlockPersonas).toHaveBeenCalledWith('ws1');
  });

  it('opens Personas at once when the Vault is already unlocked in this tab', async () => {
    fakeHost.set({ status: { state: 'needs_unlock' } });
    useE2ee.setState({ hasIdentity: true, status: 'unlocked' });
    await mount();
    expect(fakeHost.unlockPersonas).toHaveBeenCalledWith('ws1');
  });

  it('says so when Personas cannot be opened after the unlock, with a retry', async () => {
    fakeHost.set({ status: { state: 'needs_unlock' } });
    fakeHost.unlockPersonas.mockRejectedValueOnce(new Error('offline'));
    useE2ee.setState({ hasIdentity: true, status: 'unlocked' });
    await mount();
    expect(container!.querySelector('[role="alert"]')!.textContent).toContain('Something went wrong. Try again.');
    await act(async () => { button('Try again')!.click(); });
    await flush();
    expect(fakeHost.unlockPersonas).toHaveBeenCalledTimes(2);
  });
});
