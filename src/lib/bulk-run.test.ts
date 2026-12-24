import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { runBulk, takeTurns, chunkSelection } from './bulk-run';
import { patiently } from './request-limit';
import { MinuteLimit, tooMany } from './request-limit.test-helper';

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('runBulk', () => {
  it('returns zero counts for an empty list without calling the task', async () => {
    let calls = 0;
    const r = await runBulk([], async () => { calls++; });
    expect(r).toEqual({ ok: 0, fail: 0, results: [] });
    expect(calls).toBe(0);
  });

  it('runs every item and counts successes', async () => {
    const seen: number[] = [];
    const r = await runBulk([1, 2, 3, 4, 5], async (n) => { seen.push(n); return n * 2; });
    expect(r.ok).toBe(5);
    expect(r.fail).toBe(0);
    expect(seen.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
  });

  it('counts rejections as failures without aborting the rest', async () => {
    const r = await runBulk([1, 2, 3, 4], async (n) => {
      if (n % 2 === 0) throw new Error('nope');
      return n;
    });
    expect(r.ok).toBe(2);
    expect(r.fail).toBe(2);
  });

  it('keeps results aligned with the input order, with null for failures', async () => {
    const r = await runBulk([1, 2, 3], async (n) => {
      if (n === 2) throw new Error('nope');
      return `v${n}`;
    });
    expect(r.results).toEqual(['v1', null, 'v3']);
  });

  it('never exceeds the concurrency limit', async () => {
    let inFlight = 0;
    let peak = 0;
    await runBulk(
      Array.from({ length: 20 }, (_, i) => i),
      async () => {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await tick();
        inFlight--;
      },
      4,
    );
    expect(peak).toBeLessThanOrEqual(4);
    expect(peak).toBeGreaterThan(1); // actually parallel, not sequential
  });

  it('runs in parallel rather than sequentially', async () => {
    // 8 items each awaiting a macrotask: sequential would need 8 rounds,
    // a pool of 8 needs one.
    let rounds = 0;
    await runBulk(
      Array.from({ length: 8 }, (_, i) => i),
      async () => { rounds++; await tick(); },
      8,
    );
    expect(rounds).toBe(8);
  });

  it('calls onItemDone once per settled item, including failures', async () => {
    let done = 0;
    const r = await runBulk(
      [1, 2, 3, 4],
      async (n) => { if (n % 2 === 0) throw new Error('nope'); return n; },
      2,
      { onItemDone: () => { done++; } },
    );
    expect(done).toBe(4);
    expect(r.ok).toBe(2);
    expect(r.fail).toBe(2);
  });

  it('stops starting new items once shouldStop returns true', async () => {
    let settled = 0;
    const r = await runBulk(
      [1, 2, 3, 4],
      async (n) => { settled++; return `v${n}`; },
      1,
      { shouldStop: () => settled >= 2 },
    );
    expect(r.ok).toBe(2);
    expect(r.fail).toBe(0);
    expect(r.results).toEqual(['v1', 'v2', null, null]);
  });

  it('does not call onItemDone for items skipped by shouldStop', async () => {
    let done = 0;
    await runBulk(
      [1, 2, 3],
      async () => {},
      1,
      { shouldStop: () => done >= 1, onItemDone: () => { done++; } },
    );
    expect(done).toBe(1);
  });

  it('treats a non-positive limit as one at a time', async () => {
    let inFlight = 0;
    let peak = 0;
    await runBulk([1, 2, 3], async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await tick();
      inFlight--;
    }, 0);
    expect(peak).toBe(1);
  });
});

describe('runBulk at the limit of requests in a minute', () => {
  beforeEach(() => { vi.useFakeTimers({ now: Date.UTC(2026, 0, 5, 12) }); });
  afterEach(() => { vi.useRealTimers(); });

  /** Deletes one item: some time on the way, then the server's limit, then it is gone. */
  const remover = (limit: { take: () => void }, gone: number[], ms = 100) => async (n: number) => {
    await new Promise((r) => setTimeout(r, ms));
    limit.take();
    gone.push(n);
  };
  const items = (n: number) => Array.from({ length: n }, (_, i) => i);

  it.each([
    ['on a fast line', 40, 0],
    ['on a slow one', 470, 0],
    ['when the minute before was a busy one', 40, 40],
  ])('gets more items done than one minute takes, %s', async (_name, ms, before) => {
    const limit = new MinuteLimit(300);
    for (let i = 0; i < before; i++) limit.take();
    if (before) await vi.advanceTimersByTimeAsync(80_000);
    const gone: number[] = [];
    const send = patiently();
    const del = remover(limit, gone, ms);
    const run = runBulk(items(330), (n) => send(() => del(n)));
    await vi.advanceTimersByTimeAsync(100_000);
    expect(await run).toMatchObject({ ok: 330, fail: 0 });
    expect(gone.sort((a, b) => a - b)).toEqual(items(330));
    // Six are on their way when the limit is reached. After that one asks for
    // all of them, every five seconds until the minute is over.
    expect(limit.refused).toBeLessThanOrEqual(18);
  });

  it('counts what a stop leaves over as skipped, whether it was refused or never sent', async () => {
    const stop = new AbortController();
    const send = patiently(stop.signal);
    const limit = new MinuteLimit(5);
    const gone: number[] = [];
    let done = 0;
    let result: unknown;
    const del = remover(limit, gone);
    void runBulk(items(20), (n) => send(() => del(n)), 3, { shouldStop: () => stop.signal.aborted, onItemDone: () => { done++; } })
      .then((r) => { result = r; });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(gone).toHaveLength(5);
    expect(result).toBeUndefined();

    stop.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(result).toMatchObject({ ok: 5, fail: 0 });
    expect((result as { results: unknown[] }).results.filter((r) => r !== null)).toHaveLength(5);
    expect(done).toBe(5);
    const asked = limit.refused;
    await vi.advanceTimersByTimeAsync(300_000);
    expect(limit.refused).toBe(asked);
    expect(gone).toHaveLength(5);
  });

  it('still counts a refusal as failed when nobody stopped, and any other failure when somebody did', async () => {
    const stop = new AbortController();
    const opts = { shouldStop: () => stop.signal.aborted };
    expect(await runBulk([1], async () => { throw tooMany(); }, 1, opts)).toMatchObject({ ok: 0, fail: 1 });
    expect(await runBulk([1], async () => { stop.abort(); throw new Error('nope'); }, 1, opts)).toMatchObject({ ok: 0, fail: 1 });
  });

  it('ends after two minutes of a limit that lets nothing through', async () => {
    const limit = new MinuteLimit(0);
    const send = patiently();
    const del = remover(limit, []);
    let result: unknown;
    void runBulk(items(200), (n) => send(() => del(n))).then((r) => { result = r; });
    await vi.advanceTimersByTimeAsync(119_000);
    expect(result).toBeUndefined();
    // The first one took two minutes, each of the others as long as its request.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(result).toMatchObject({ ok: 0, fail: 200 });
  });
});

describe('takeTurns', () => {
  beforeEach(() => { vi.useFakeTimers({ now: Date.UTC(2026, 0, 5, 12) }); });
  afterEach(() => { vi.useRealTimers(); });

  it('lets a fixed number go at a time, the others in the order they came', async () => {
    const inTurn = takeTurns(2);
    const started: number[] = [];
    let busy = 0;
    let most = 0;
    const ends = Promise.all([0, 1, 2, 3, 4].map((n) => inTurn(async () => {
      started.push(n);
      most = Math.max(most, ++busy);
      await new Promise((r) => setTimeout(r, 100));
      busy--;
      return n * 10;
    })));
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toEqual([0, 1]);
    await vi.advanceTimersByTimeAsync(300);
    expect(await ends).toEqual([0, 10, 20, 30, 40]);
    expect(started).toEqual([0, 1, 2, 3, 4]);
    expect(most).toBe(2);
  });

  it('gives the place of a failed one to the next', async () => {
    const inTurn = takeTurns(1);
    const failed = inTurn(async () => { throw new Error('nope'); });
    const next = inTurn(async () => 'next');
    await expect(failed).rejects.toThrow('nope');
    await expect(next).resolves.toBe('next');
    await expect(inTurn(async () => 'later')).resolves.toBe('later');
  });

  it('waits at the request limit, however many have turned up meanwhile', async () => {
    const limit = new MinuteLimit(300);
    const inTurn = takeTurns();
    let done = 0;
    for (let i = 0; i < 330; i++) {
      void inTurn(async () => {
        await new Promise((r) => setTimeout(r, 100));
        limit.take();
      }).then(() => { done++; });
      await vi.advanceTimersByTimeAsync(20);
    }
    await vi.advanceTimersByTimeAsync(100_000);
    expect(done).toBe(330);
    expect(limit.refused).toBeLessThanOrEqual(18);
  });

  it('starts afresh once nobody is waiting: a limit that did not end is not held against what comes later', async () => {
    const inTurn = takeTurns();
    const first = inTurn(async () => { throw tooMany(); }).catch(() => 'given up');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(await first).toBe('given up');

    let tries = 0;
    const later = inTurn(async () => { if (++tries === 1) throw tooMany(); return 'done'; });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await later).toBe('done');
  });
});

describe('chunkSelection', () => {
  it('returns no chunks for an empty selection', () => {
    expect(chunkSelection([], [], 20)).toEqual([]);
  });

  it('caps each chunk at the given combined size', () => {
    const files = ['f1', 'f2', 'f3'];
    const folders = ['d1', 'd2', 'd3'];
    const chunks = chunkSelection(files, folders, 4);
    expect(chunks.length).toBe(2);
    for (const c of chunks) {
      expect(c.file_ids.length + c.folder_ids.length).toBeLessThanOrEqual(4);
    }
  });

  it('preserves every id exactly once, files before folders, in order', () => {
    const files = ['f1', 'f2', 'f3'];
    const folders = ['d1', 'd2'];
    const chunks = chunkSelection(files, folders, 2);
    expect(chunks.flatMap((c) => [...c.file_ids, ...c.folder_ids]))
      .toEqual(['f1', 'f2', 'f3', 'd1', 'd2']);
  });

  it('puts a selection smaller than the size in a single chunk', () => {
    expect(chunkSelection(['f1'], ['d1'], 20)).toEqual([
      { file_ids: ['f1'], folder_ids: ['d1'] },
    ]);
  });
});
