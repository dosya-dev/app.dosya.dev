import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@/api/client';
import { tooMany } from '@/lib/request-limit.test-helper';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { useFavouriteFiles, FAVOURITES_CHANGED_EVENT } = await import('./use-favourite-files');
const { useWorkspace } = await import('@/stores/workspace');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root;
let container: HTMLDivElement;
let hook: ReturnType<typeof useFavouriteFiles>;
/** The server's favourites, the files it was asked to add, and what it answers to the coming ones (`null`: it adds them). */
let starred: string[];
let asked: string[];
let answers: (Error | null)[];
const changed = vi.fn();

beforeEach(async () => {
  vi.useFakeTimers();
  starred = ['old'];
  asked = [];
  answers = [];
  useWorkspace.setState({ activeId: 'ws_1' });
  apiMock.mockImplementation(async (_path: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return { ok: true, files: starred.map((file_id) => ({ file_id })) };
    const { file_id } = JSON.parse(String(init.body)) as { file_id: string };
    asked.push(file_id);
    const refusal = answers.shift();
    if (refusal) throw refusal;
    starred.push(file_id);
    return { ok: true };
  });
  window.addEventListener(FAVOURITES_CHANGED_EVENT, changed);
  function Probe() { hook = useFavouriteFiles(); return null; }
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(<QueryClientProvider client={new QueryClient()}><Probe /></QueryClientProvider>); });
  await act(async () => { await vi.advanceTimersByTimeAsync(10); });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  window.removeEventListener(FAVOURITES_CHANGED_EVENT, changed);
  changed.mockReset();
  apiMock.mockReset();
  vi.useRealTimers();
});

/** Adds the files and lets `ms` go by; resolves with what the call came to. */
async function add(files: string[], ms: number): Promise<unknown> {
  let end: unknown = 'still running';
  await act(async () => {
    hook.add(files).then(() => { end = 'done'; }, (err: unknown) => { end = err; });
    await vi.advanceTimersByTimeAsync(ms);
  });
  return end;
}

describe('useFavouriteFiles.add', () => {
  it('waits at the request limit instead of leaving out the rest of the selection', async () => {
    answers = [null, tooMany(), tooMany()];
    expect(await add(['a', 'old', 'b', 'c'], 10_000)).toBe('done');
    expect(asked).toEqual(['a', 'b', 'b', 'b', 'c']);
    expect(starred).toEqual(['old', 'a', 'b', 'c']);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('ends at any other failure, as before, and shows what was added until then', async () => {
    const gone = new ApiError(404, '{"error":"File not found"}');
    answers = [null, gone];
    expect(await add(['a', 'b', 'c'], 10_000)).toBe(gone);
    expect(asked).toEqual(['a', 'b']);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(hook.ids).toEqual(new Set(['old', 'a']));
  });
});
