import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { requestAutoShareLink, autoShareToasts, createAutoShareBatcher } = await import('./auto-share');
const { ApiError } = await import('@/api/client');
const { MinuteLimit } = await import('./request-limit.test-helper');

/**
 * auto_share_link for web uploads: each landed file asks the ordinary share
 * door for a link, and one finished batch raises one summary toast.
 */
describe('requestAutoShareLink', () => {
  beforeEach(() => apiMock.mockReset());

  it('asks the file share door with an empty body (the server applies the defaults)', async () => {
    apiMock.mockResolvedValue({ ok: true, link: { url: 'https://dosya.dev/s/abc' } });
    const r = await requestAutoShareLink('file_1', 'a.jpg');
    expect(r).toEqual({ kind: 'created', url: 'https://dosya.dev/s/abc', fileName: 'a.jpg' });
    expect(apiMock).toHaveBeenCalledWith('/api/files/file_1/share', { method: 'POST', body: '{}' });
  });

  it('asks for the expiry upload init chose (workspace default, else 7 days)', async () => {
    apiMock.mockResolvedValue({ ok: true, link: { url: 'https://dosya.dev/s/abc' } });
    await requestAutoShareLink('file_1', 'a.jpg', 7);
    expect(apiMock).toHaveBeenCalledWith('/api/files/file_1/share', { method: 'POST', body: '{"expires_in_days":7}' });
  });

  it('reports a forced password, so the toast can say why there is no link', async () => {
    apiMock.mockRejectedValueOnce(new ApiError(400, JSON.stringify({ ok: false, error: 'This workspace requires a password on all share links', code: 'share_password_required' })));
    expect(await requestAutoShareLink('file_1', 'a.jpg')).toEqual({ kind: 'password_required' });
  });

  it('carries the free-plan cap sentence, and skips other refusals quietly', async () => {
    apiMock.mockRejectedValueOnce(new ApiError(403, JSON.stringify({ ok: false, error: 'The free plan allows 5 active share links at a time.', code: 'share_free_link_limit' })));
    expect(await requestAutoShareLink('f', 'a')).toEqual({ kind: 'refused', message: 'The free plan allows 5 active share links at a time.' });
    apiMock.mockRejectedValueOnce(new ApiError(403, JSON.stringify({ ok: false, error: "You don't have permission to create share links" })));
    expect(await requestAutoShareLink('f', 'a')).toEqual({ kind: 'skipped' });
    apiMock.mockRejectedValueOnce(new TypeError('network'));
    expect(await requestAutoShareLink('f', 'a')).toEqual({ kind: 'skipped' });
  });
});

describe('autoShareToasts', () => {
  it('offers Copy link for a single file', () => {
    const [toast, ...rest] = autoShareToasts([{ kind: 'created', url: 'https://dosya.dev/s/abc', fileName: 'a.jpg' }]);
    expect(rest).toEqual([]);
    expect(toast).toMatchObject({ kind: 'success', title: 'Share link created', description: 'a.jpg', action: { label: 'Copy link', copy: 'https://dosya.dev/s/abc' } });
  });

  it('summarises many files in one toast that opens Shared', () => {
    const toasts = autoShareToasts([
      { kind: 'created', url: 'u1', fileName: 'a' },
      { kind: 'created', url: 'u2', fileName: 'b' },
      { kind: 'created', url: 'u3', fileName: 'c' },
    ]);
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatchObject({ kind: 'success', title: '3 share links created', action: { label: 'View in Shared', openShared: true } });
  });

  it('says once that a password is needed, however many files hit it', () => {
    const toasts = autoShareToasts([{ kind: 'password_required' }, { kind: 'password_required' }]);
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatchObject({ kind: 'info', title: 'Password required' });
    expect(toasts[0].description).toContain('requires a password on every share link');
  });

  it('raises nothing when every file was skipped', () => {
    expect(autoShareToasts([{ kind: 'skipped' }, { kind: 'skipped' }])).toEqual([]);
  });
});

describe('createAutoShareBatcher', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('waits for the queue to go quiet, then raises one toast for the whole batch', async () => {
    let busy = true;
    const emit = vi.fn();
    const b = createAutoShareBatcher({
      isBusy: () => busy,
      request: async (id, name) => ({ kind: 'created', url: `u-${id}`, fileName: name }),
      emit,
      settleMs: 100,
    });
    await b.add('1', 'a');
    await b.add('2', 'b');
    await vi.advanceTimersByTimeAsync(500);
    expect(emit).not.toHaveBeenCalled(); // uploads still running
    busy = false;
    await vi.advanceTimersByTimeAsync(150);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit.mock.calls[0][0]).toMatchObject({ title: '2 share links created' });
  });

  it('does not flush while a share request is still in flight', async () => {
    const emit = vi.fn();
    let release!: () => void;
    const slow = new Promise<void>((r) => { release = r; });
    const b = createAutoShareBatcher({
      isBusy: () => false,
      request: async (id, name) => {
        if (id === '2') await slow;
        return { kind: 'created', url: `u-${id}`, fileName: name };
      },
      emit,
      settleMs: 100,
    });
    await b.add('1', 'a');
    const second = b.add('2', 'b');
    await vi.advanceTimersByTimeAsync(300);
    expect(emit).not.toHaveBeenCalled();
    release();
    await second;
    await vi.advanceTimersByTimeAsync(150);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit.mock.calls[0][0]).toMatchObject({ title: '2 share links created' });
  });

  // One link per file is one request per file, and small files land faster
  // than the API takes these. A refused one used to go without its link, and
  // nothing said so.
  it('every file of a large batch gets its link, also when there are more than one minute takes', async () => {
    vi.setSystemTime(Date.UTC(2026, 0, 5, 12));
    const limit = new MinuteLimit(300);
    apiMock.mockReset();
    apiMock.mockImplementation(async (path: string) => {
      await new Promise((r) => setTimeout(r, 100));
      limit.take();
      return { ok: true, link: { url: `https://dosya.dev${path}` } };
    });
    const emit = vi.fn();
    const b = createAutoShareBatcher({ isBusy: () => false, emit });
    for (let i = 0; i < 330; i++) {
      void b.add(`file_${i}`, `${i}.jpg`);
      await vi.advanceTimersByTimeAsync(20);
    }
    await vi.advanceTimersByTimeAsync(100_000);

    expect(limit.passed).toBe(330);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit.mock.calls[0][0]).toMatchObject({ kind: 'success', title: '330 share links created' });
    expect(limit.refused).toBeLessThanOrEqual(18);
  });
});
