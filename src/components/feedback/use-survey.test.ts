import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act, createElement, useEffect, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const fetchSurvey = vi.fn();
const markShown = vi.fn();
const answerSurvey = vi.fn();
const skipSurvey = vi.fn();
vi.mock('@/api/feedback', () => ({
  fetchSurvey: (...a: unknown[]) => fetchSurvey(...a),
  markShown: (...a: unknown[]) => markShown(...a),
  answerSurvey: (...a: unknown[]) => answerSurvey(...a),
  skipSurvey: (...a: unknown[]) => skipSurvey(...a),
}));

let pathname = '/';
let search = '';
vi.mock('react-router-dom', () => ({ useLocation: () => ({ pathname, search }) }));

const { useSurvey } = await import('./use-survey');
const { useSession } = await import('@/stores/session');
const { useUploads } = await import('@/stores/uploads');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

const SURVEY = { id: 's1', questions: [{ id: 'q1', type: 'score' as const, prompt: 'Rate' }] };
const HOUR = 3600_000;

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); }, removeItem: (k) => { m.delete(k); },
    clear: () => m.clear(), key: () => null, get length() { return m.size; },
  } as Storage;
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const out: { latest: ReturnType<typeof useSurvey> | null } = { latest: null };
let clock = 1_000_000;

function Probe({ storage }: { storage: Storage }) {
  const value = useSurvey({ now: () => clock, idleMs: 20_000, storage });
  useEffect(() => { out.latest = value; });
  return null;
}
async function mount(storage: Storage = memoryStorage(), strict = false) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { const el = createElement(Probe, { storage });
    root!.render(strict ? createElement(StrictMode, null, el) : el); });
  return storage;
}
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
function setVisibility(v: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers();
  pathname = '/';
  search = '';
  clock = 1_000_000;
  out.latest = null;
  fetchSurvey.mockResolvedValue(SURVEY);
  markShown.mockResolvedValue(true);
  answerSurvey.mockResolvedValue(undefined);
  skipSurvey.mockResolvedValue(undefined);
  useSession.setState({ user: { id: 'u1', features: { support_chat: true, feedback: true } } as never });
  useUploads.setState({ items: [] });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove(); root = null; container = null;
  vi.useRealTimers();
  setVisibility('visible');
  [fetchSurvey, markShown, answerSurvey, skipSurvey].forEach((f) => f.mockReset());
});

describe('useSurvey', () => {
  it('fetches on launch and shows after 20 s idle', async () => {
    await mount();
    expect(fetchSurvey).toHaveBeenCalledTimes(1);
    await tick(19_000);
    expect(out.latest!.survey).toBeNull();
    await tick(1_000);
    expect(markShown).toHaveBeenCalledWith('s1');
    expect(out.latest!.survey?.id).toBe('s1');
  });

  it('does not fetch twice within 6 h', async () => {
    const storage = await mount();
    act(() => root!.unmount()); root = null; container?.remove();
    await mount(storage);
    expect(fetchSurvey).toHaveBeenCalledTimes(1);
    clock += 6 * HOUR + 1;
    act(() => root!.unmount()); root = null; container?.remove();
    await mount(storage);
    expect(fetchSurvey).toHaveBeenCalledTimes(2);
  });

  it('fetches again when the tab becomes visible after 6 h', async () => {
    fetchSurvey.mockResolvedValue(null);
    await mount();
    expect(fetchSurvey).toHaveBeenCalledTimes(1);
    await act(async () => { setVisibility('hidden'); });
    clock += 6 * HOUR + 1;
    await act(async () => { setVisibility('visible'); });
    expect(fetchSurvey).toHaveBeenCalledTimes(2);
  });

  it('does not fetch when features.feedback is false', async () => {
    useSession.setState({ user: { id: 'u1', features: { support_chat: true, feedback: false } } as never });
    await mount();
    await tick(30_000);
    expect(fetchSurvey).not.toHaveBeenCalled();
    expect(out.latest!.survey).toBeNull();
  });

  it('does not show while uploads active, and restarts the wait after', async () => {
    useUploads.setState({ items: [{ id: 'a', status: 'uploading', fileSize: 10, bytesUploaded: 1 }] as never });
    await mount();
    await tick(60_000);
    expect(markShown).not.toHaveBeenCalled();
    await act(async () => { useUploads.setState({ items: [] }); });
    await tick(19_000);
    expect(markShown).not.toHaveBeenCalled();
    await tick(1_000);
    expect(out.latest!.survey?.id).toBe('s1');
  });

  it('does not show on /viewer route', async () => {
    pathname = '/viewer/abc';
    await mount();
    await tick(60_000);
    expect(markShown).not.toHaveBeenCalled();
    expect(out.latest!.survey).toBeNull();
  });

  it('does not mark it shown while the file viewer is open on /files?view=', async () => {
    pathname = '/files';
    search = '?view=f1';
    await mount();
    await tick(60_000);
    expect(markShown).not.toHaveBeenCalled();
    expect(out.latest!.survey).toBeNull();
  });

  it('shows on /files with other search params', async () => {
    pathname = '/files';
    search = '?folder=abc&panel=f1';
    await mount();
    await tick(20_000);
    expect(out.latest!.survey?.id).toBe('s1');
  });

  it('shows on /files routes', async () => {
    pathname = '/files/folder/1';
    await mount();
    await tick(20_000);
    expect(out.latest!.survey?.id).toBe('s1');
  });

  it('waits only while the tab is visible', async () => {
    await mount();
    await tick(10_000);
    await act(async () => { setVisibility('hidden'); });
    await tick(60_000);
    expect(markShown).not.toHaveBeenCalled();
    await act(async () => { setVisibility('visible'); });
    await tick(19_000);
    expect(markShown).not.toHaveBeenCalled();
    await tick(1_000);
    expect(out.latest!.survey?.id).toBe('s1');
  });

  it('markShown false -> nothing rendered', async () => {
    markShown.mockResolvedValue(false);
    await mount();
    await tick(20_000);
    expect(markShown).toHaveBeenCalledTimes(1);
    expect(out.latest!.survey).toBeNull();
    await tick(60_000);
    expect(markShown).toHaveBeenCalledTimes(1);
  });

  it('onAnswer sends answers and closes', async () => {
    await mount();
    await tick(20_000);
    await act(async () => { await out.latest!.onAnswer([{ question_id: 'q1', score: 9 }]); });
    expect(answerSurvey).toHaveBeenCalledWith('s1', [{ question_id: 'q1', score: 9 }]);
    expect(out.latest!.survey).toBeNull();
  });

  it('onSkip with answers sends them first, then skips', async () => {
    await mount();
    await tick(20_000);
    await act(async () => { await out.latest!.onSkip([{ question_id: 'q1', score: 4 }]); });
    expect(answerSurvey).toHaveBeenCalledWith('s1', [{ question_id: 'q1', score: 4 }]);
    expect(skipSurvey).toHaveBeenCalledWith('s1');
    expect(answerSurvey.mock.invocationCallOrder[0]).toBeLessThan(skipSurvey.mock.invocationCallOrder[0]);
    expect(out.latest!.survey).toBeNull();
  });

  it('onClose calls skip', async () => {
    await mount();
    await tick(20_000);
    await act(async () => { await out.latest!.onClose(); });
    expect(skipSurvey).toHaveBeenCalledWith('s1');
    expect(answerSurvey).not.toHaveBeenCalled();
    expect(out.latest!.survey).toBeNull();
  });

  it('keeps a survey whose tab was hidden while the request was in flight', async () => {
    let resolve!: (v: typeof SURVEY) => void;
    fetchSurvey.mockReturnValue(new Promise((r) => { resolve = r; }));
    await mount();
    await act(async () => { setVisibility('hidden'); });
    await act(async () => { resolve(SURVEY); });
    expect(fetchSurvey).toHaveBeenCalledTimes(1);
    await act(async () => { setVisibility('visible'); });
    await tick(20_000);
    expect(out.latest!.survey?.id).toBe('s1');
  });

  it('shows the survey under StrictMode', async () => {
    await mount(memoryStorage(), true);
    await tick(20_000);
    expect(fetchSurvey).toHaveBeenCalledTimes(1);
    expect(out.latest!.survey?.id).toBe('s1');
  });

  it('does not stamp lastFetch when the request fails, so it is retried', async () => {
    fetchSurvey.mockRejectedValueOnce(new Error('offline'));
    const storage = await mount();
    expect(storage.getItem('dosya.survey.lastFetch')).toBeNull();
    act(() => root!.unmount()); root = null; container?.remove();
    await mount(storage);
    expect(fetchSurvey).toHaveBeenCalledTimes(2);
  });

  it('survives a storage that throws', async () => {
    const bad = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } } as unknown as Storage;
    await mount(bad);
    await tick(20_000);
    expect(out.latest!.survey?.id).toBe('s1');
  });
});
