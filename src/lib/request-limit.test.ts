import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import { isRequestLimit, patiently, retryAfterOf } from './request-limit';
import { tooMany } from './request-limit.test-helper';

const TWO_MINUTES = 120_000;

describe('retryAfterOf', () => {
  const answer = (headers: Record<string, string>) => retryAfterOf(new Response(null, { status: 429, headers }));

  it('reads the seconds the server names', () => {
    expect(answer({ 'Retry-After': '42' })).toBe(42);
    expect(answer({ 'Retry-After': '0' })).toBe(0);
  });

  it('is null without the header, and for one that is no number of seconds', () => {
    expect(answer({})).toBeNull();
    expect(answer({ 'Retry-After': '' })).toBeNull();
    expect(answer({ 'Retry-After': 'soon' })).toBeNull();
    expect(answer({ 'Retry-After': 'Wed, 21 Oct 2026 07:28:00 GMT' })).toBeNull();
  });
});

describe('isRequestLimit', () => {
  it('is a 429 that passes within a minute, as an error or as an answer', () => {
    expect(isRequestLimit(tooMany(1))).toBe(true);
    expect(isRequestLimit(tooMany(60))).toBe(true);
    expect(isRequestLimit({ ok: false, status: 429, retryAfter: 30 })).toBe(true);
  });

  it('is nothing else', () => {
    for (const other of [
      tooMany(null), tooMany(61), new ApiError(503, 'busy', 30), new ApiError(403, 'no'),
      new TypeError('Failed to fetch'), { status: 429 }, null, undefined, 'Too many requests',
    ]) expect(isRequestLimit(other), String(other)).toBe(false);
  });
});

describe('patiently', () => {
  let t0: number;
  beforeEach(() => { vi.useFakeTimers(); t0 = Date.now(); });
  afterEach(() => { vi.useRealTimers(); });

  /**
   * A request with its answers given beforehand (the last one repeats). `at`
   * holds the seconds at which it was sent.
   */
  function request(...answers: (string | Error)[]) {
    const at: number[] = [];
    const send = async (): Promise<string> => {
      at.push((Date.now() - t0) / 1000);
      const answer = answers.length > 1 ? answers.shift()! : answers[0]!;
      if (answer instanceof Error) throw answer;
      return answer;
    };
    return { send, at };
  }

  /** The same request on a line where its answer takes `ms`. */
  const slow = (r: { send: () => Promise<string> }, ms: number) => async (): Promise<string> => {
    const [answer] = await Promise.allSettled([r.send(), new Promise((resolve) => { setTimeout(resolve, ms); })]);
    if (answer.status === 'rejected') throw answer.reason;
    return answer.value;
  };

  /** What a promise came to, without leaving a rejection unhandled in between. */
  function follow<R>(p: Promise<R>) {
    const end: { value?: R; error?: unknown; at?: number } = {};
    p.then((value) => { end.value = value; }, (error: unknown) => { end.error = error; })
      .finally(() => { end.at = (Date.now() - t0) / 1000; });
    return end;
  }

  it('sends a refused request again after a rest and hands on its answer', async () => {
    const a = request(tooMany(), 'a');
    const end = follow(patiently()(a.send));
    await vi.advanceTimersByTimeAsync(4_999);
    expect(a.at).toEqual([0]);
    await vi.advanceTimersByTimeAsync(1);
    expect(a.at).toEqual([0, 5]);
    expect(end).toEqual({ value: 'a', at: 5 });
  });

  it('rests five seconds whatever time the server names, and as often as it takes', async () => {
    const a = request(tooMany(1), tooMany(0), tooMany(60), 'a');
    const end = follow(patiently()(a.send));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(a.at).toEqual([0, 5, 10, 15]);
    expect(end).toEqual({ value: 'a', at: 15 });
  });

  it('takes one rest for two that hear the limit at the same moment, and lets one of them ask first', async () => {
    const send = patiently();
    const a = request(tooMany(), tooMany(), 'a');
    const b = request(tooMany(), 'b');
    const ends = [follow(send(slow(a, 300))), follow(send(slow(b, 300)))];
    await vi.advanceTimersByTimeAsync(20_000);
    // Both refused at 0.3. The second refusal of the first one is heard by it alone.
    expect(a.at).toEqual([0, 5.3, 10.6]);
    expect(b.at).toEqual([0, 10.9]);
    expect(ends).toEqual([{ value: 'a', at: 10.9 }, { value: 'b', at: 11.2 }]);
  });

  // Near the limit there is room for a few requests a second. Of six sent side
  // by side most would be refused, after every single rest.
  it('sends one at a time after a rest, and side by side again when five seconds have gone well', async () => {
    const send = patiently();
    const three = [request(tooMany(), 'a'), request(tooMany(), 'b'), request(tooMany(), 'c')];
    for (const r of three) follow(send(slow(r, 1_000)));
    await vi.advanceTimersByTimeAsync(9_000);
    // All refused at 1, so the rest ends at 6.
    expect(three.map((r) => r.at)).toEqual([[0, 6], [0, 7], [0, 8]]);

    const more = Array.from({ length: 5 }, () => request('more'));
    for (const r of more.slice(0, 2)) follow(send(slow(r, 1_000)));
    await vi.advanceTimersByTimeAsync(2_000);
    for (const r of more.slice(2)) follow(send(slow(r, 1_000)));
    await vi.advanceTimersByTimeAsync(0);
    expect(more.map((r) => r.at)).toEqual([[9], [10], [11], [11], [11]]);
  });

  it('holds back a request that would start during a rest', async () => {
    const send = patiently();
    const a = request(tooMany(), 'a');
    const b = request('b');
    follow(send(a.send));
    await vi.advanceTimersByTimeAsync(2_000);
    const end = follow(send(b.send));
    await vi.advanceTimersByTimeAsync(2_999);
    expect(b.at).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(b.at).toEqual([5]);
    expect(end.value).toBe('b');
  });

  it('gives a request up after two minutes, with the words of the server', async () => {
    const last = tooMany(7);
    const a = request(...Array.from({ length: 24 }, () => tooMany()), last);
    const end = follow(patiently()(a.send));
    await vi.advanceTimersByTimeAsync(TWO_MINUTES - 1);
    expect(end).toEqual({});
    await vi.advanceTimersByTimeAsync(1);
    expect(end.error).toBe(last);
    expect(end.at).toBe(120);
    expect(a.at).toHaveLength(25);
    await vi.advanceTimersByTimeAsync(TWO_MINUTES);
    expect(a.at).toHaveLength(25);
  });

  it('does not make the rest of the action wait as long, until one gets through', async () => {
    const send = patiently();
    const a = request(tooMany());
    const b = request(tooMany());
    const ends = [follow(send(a.send)), follow(send(b.send))];
    await vi.advanceTimersByTimeAsync(TWO_MINUTES);
    // The one that had waited beside it is asked once more and then fails too.
    expect(ends.map((e) => e.at)).toEqual([120, 120]);
    expect(b.at).toEqual([0, 120]);

    const c = request(tooMany());
    const refused = follow(send(c.send));
    await vi.advanceTimersByTimeAsync(0);
    expect(refused.at).toBe(120);
    expect(c.at).toEqual([120]);

    // Room again: the next refusal is worth waiting for.
    await expect(send(request('d').send)).resolves.toBe('d');
    const e = request(tooMany(), 'e');
    const end = follow(send(e.send));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(end).toEqual({ value: 'e', at: 125 });
  });

  it.each([
    ['without the time to wait', tooMany(null)],
    ['with a time of more than a minute', tooMany(61)],
  ])('passes on a 429 %s at once', async (_name, refusal) => {
    const a = request(refusal);
    const end = follow(patiently()(a.send));
    await vi.advanceTimersByTimeAsync(0);
    expect(end.error).toBe(refusal);
    await vi.advanceTimersByTimeAsync(TWO_MINUTES);
    expect(a.at).toEqual([0]);
  });

  it('passes on any other failure at once, and then the others go on', async () => {
    const send = patiently();
    const gone = new ApiError(404, 'gone');
    const a = request(tooMany(), gone);
    const b = request(tooMany(), 'b');
    const ends = [follow(send(a.send)), follow(send(b.send))];
    await vi.advanceTimersByTimeAsync(5_000);
    expect(a.at).toEqual([0, 5]);
    expect(ends[0].error).toBe(gone);
    expect(ends[1]).toEqual({ value: 'b', at: 5 });

    const offline = new TypeError('Failed to fetch');
    await expect(send(request(offline).send)).rejects.toBe(offline);
  });

  it('a stop ends the rest at once: what waited was not done, and nothing more is sent', async () => {
    const stop = new AbortController();
    const send = patiently(stop.signal);
    const refusal = tooMany();
    const a = request(refusal, 'a');
    const b = request('b');
    const ends = [follow(send(a.send))];
    await vi.advanceTimersByTimeAsync(1_000);
    ends.push(follow(send(b.send)));
    await vi.advanceTimersByTimeAsync(500);
    stop.abort();
    await vi.advanceTimersByTimeAsync(0);
    for (const end of ends) {
      expect(end.error).toBe(refusal);
      expect(end.at).toBe(1.5);
    }
    await vi.advanceTimersByTimeAsync(TWO_MINUTES);
    expect(a.at).toEqual([0]);
    expect(b.at).toEqual([]);
  });

  it('a stop while one goes alone: that one ends as it ends, and those behind it are not sent', async () => {
    const stop = new AbortController();
    const send = patiently(stop.signal);
    const refusal = tooMany();
    const three = [request(refusal, 'a'), request(refusal, 'b'), request(refusal, 'c')];
    const ends = three.map((r) => follow(send(slow(r, 1_000))));
    // Refused at 1. The first goes from 6 to 7, the second from 7 to 8.
    await vi.advanceTimersByTimeAsync(7_500);
    stop.abort();
    await vi.advanceTimersByTimeAsync(TWO_MINUTES);
    expect(ends).toEqual([{ value: 'a', at: 7 }, { value: 'b', at: 8 }, { error: refusal, at: 8 }]);
    expect(three.map((r) => r.at)).toEqual([[0, 6], [0, 7], [0]]);
  });

  it.each([
    ['the first time', 1],
    ['when it was sent again', 2],
  ])('does not rest over a refusal that comes after the stop, %s', async (_name, nth) => {
    const stop = new AbortController();
    const refusal = tooMany();
    const a = request(refusal);
    const end = follow(patiently(stop.signal)(() => {
      const answer = a.send();
      if (a.at.length === nth) stop.abort();
      return answer;
    }));
    await vi.advanceTimersByTimeAsync(5_000 * (nth - 1));
    expect(a.at).toHaveLength(nth);
    expect(end.error).toBe(refusal);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('leaves nothing behind for the next action', async () => {
    const stop = new AbortController();
    const one = request(tooMany(), 'one');
    follow(patiently(stop.signal)(one.send));
    const resting = request('at once');
    follow(patiently()(resting.send));
    await vi.advanceTimersByTimeAsync(0);
    expect(resting.at).toEqual([0]);
    stop.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
