import { ApiError } from '@/api/client';

const MINUTE = 60_000;

/** What api() throws for "Too many requests"; null when the answer does not say when to come back. */
export const tooMany = (retryAfter: number | null = 42) =>
  new ApiError(429, JSON.stringify({ ok: false, error: 'Too many requests' }), retryAfter);

/**
 * A stand-in for the API's limit of requests in a minute. It counts as the API
 * does (apps/api/src/lib/rate-limit.ts): minutes by the clock, where the one
 * before weighs in for as long as the last 60 seconds still reach into it.
 */
export class MinuteLimit {
  passed = 0;
  refused = 0;
  private start = Date.now() - (Date.now() % MINUTE);
  private current = 0;
  private before = 0;

  constructor(private readonly max = 300) {}

  /** Lets one request in, or throws what api() makes of the refusal. */
  take(): void {
    const now = Date.now();
    while (now >= this.start + MINUTE) {
      this.before = this.current;
      this.current = 0;
      this.start += MINUTE;
    }
    const inTheLastMinute = this.current + this.before * (1 - (now - this.start) / MINUTE);
    if (inTheLastMinute + 1 > this.max) {
      this.refused++;
      throw tooMany(Math.max(1, (this.start + MINUTE) / 1000 - Math.floor(now / 1000)));
    }
    this.current++;
    this.passed++;
  }
}
