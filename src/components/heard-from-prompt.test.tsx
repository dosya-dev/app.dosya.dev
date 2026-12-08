import { describe, it, expect, afterEach, beforeAll, beforeEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { default: HeardFromPrompt, dismissKey } = await import('./heard-from-prompt');
const { useSession } = await import('@/stores/session');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const baseUser = { id: 'usr_1', name: 'A', email: 'a@example.com', avatar_url: null, deletion_scheduled_for: null };

let root: Root | null = null;
let container: HTMLDivElement | null = null;
beforeEach(() => { localStorage.clear(); });
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  apiMock.mockReset();
  vi.useRealTimers();
  useSession.setState({ user: null });
});

async function render(user: Record<string, unknown> | null, path = '/') {
  useSession.setState({ user: user as never });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<MemoryRouter initialEntries={[path]}><HeardFromPrompt /></MemoryRouter>);
  });
}
const q = (id: string) => container!.querySelector<HTMLElement>(`[data-testid="${id}"]`);

describe('HeardFromPrompt', () => {
  it('asks a user who has not answered, on the dashboard', async () => {
    await render({ ...baseUser, tour_completed: true, heard_from_answered: false });
    expect(q('heard-from-prompt')).toBeTruthy();
    expect(q('heard-from-search')).toBeTruthy();
  });

  it('stays hidden when answered, when the API omits the field, or mid-tour', async () => {
    await render({ ...baseUser, tour_completed: true, heard_from_answered: true });
    expect(q('heard-from-prompt')).toBeNull();
    act(() => root!.unmount()); container!.remove(); root = null;
    await render({ ...baseUser, tour_completed: true });
    expect(q('heard-from-prompt')).toBeNull();
    act(() => root!.unmount()); container!.remove(); root = null;
    await render({ ...baseUser, tour_completed: false, heard_from_answered: false });
    expect(q('heard-from-prompt')).toBeNull();
  });

  it('stays off pages where people are busy', async () => {
    await render({ ...baseUser, tour_completed: true, heard_from_answered: false }, '/settings');
    expect(q('heard-from-prompt')).toBeNull();
  });

  it('"Not now" hides it and remembers that in this browser', async () => {
    await render({ ...baseUser, tour_completed: true, heard_from_answered: false });
    await act(async () => { q('heard-from-prompt-dismiss')!.click(); });
    expect(q('heard-from-prompt')).toBeNull();
    expect(localStorage.getItem(dismissKey('usr_1'))).toBe('1');
    act(() => root!.unmount()); container!.remove(); root = null;
    await render({ ...baseUser, tour_completed: true, heard_from_answered: false });
    expect(q('heard-from-prompt')).toBeNull();
  });

  it('thanks, then goes away and marks the session answered', async () => {
    vi.useFakeTimers();
    apiMock.mockResolvedValue({ ok: true });
    await render({ ...baseUser, tour_completed: true, heard_from_answered: false });
    await act(async () => { q('heard-from-ai')!.click(); await Promise.resolve(); });
    expect(container!.textContent).toContain('Thanks!');
    expect(q('heard-from-prompt-dismiss')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(3000); });
    expect(useSession.getState().user?.heard_from_answered).toBe(true);
    expect(q('heard-from-prompt')).toBeNull();
  });
});
