/**
 * The API's limit of requests in a minute, and how an action lives with it.
 *
 * One person may send 300 requests a minute, and a role can have a lower limit
 * of its own. Above that the API answers 429 with a Retry-After of up to 60
 * seconds and has done nothing, so the very same request can go again. A 429
 * that names no time, or a longer one, is another kind of refusal (a cap for
 * the day, say) and fails like any other.
 *
 * The upload queue waits in a way of its own (sendPatiently in
 * upload-runner.ts); no rest is shared with it.
 *
 * No imports here: api/client.ts reads the header with this.
 */

/** The Retry-After header of an answer, in seconds. Null when there is none, or when it is no number. */
export function retryAfterOf(res: Response): number | null {
  const raw = res.headers.get('Retry-After');
  return raw && Number.isFinite(Number(raw)) ? Number(raw) : null;
}

/** Too many requests in the last minute. Takes an error of api() as well as a failed answer. */
export function isRequestLimit(refusal: unknown): refusal is { status: 429; retryAfter: number } {
  const { status, retryAfter } = (refusal ?? {}) as { status?: unknown; retryAfter?: unknown };
  return status === 429 && typeof retryAfter === 'number' && retryAfter <= 60;
}

// As in the upload queue: five seconds, also when the server says one. 24 of
// them make two minutes.
const REST_MS = 5000;
const MAX_RESTS = 24;

/** Resolves after one rest, or as soon as `signal` aborts. */
function rest(signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve(); return; }
    const end = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', end);
      resolve();
    };
    const timer = setTimeout(end, REST_MS);
    signal?.addEventListener('abort', end);
  });
}

/**
 * For one action that sends many requests. The returned function sends a
 * single one, and when the limit refuses it, sends it again after a rest. What
 * it throws is final, so a caller that keeps a list of failures notes them
 * around it.
 *
 * All requests of the action rest together. Then they go one at a time, until
 * five seconds have passed without another refusal: near the limit there is
 * room for a few requests a second, and of six sent side by side most would be
 * refused, after every single rest.
 *
 * A request that is refused for two minutes in a row fails with the server's
 * own words. What is left is then sent once each without a rest, until one
 * gets through: two minutes for every item would keep a dialog open for hours.
 *
 * `signal` is the person's Stop. It ends a rest at once, and what was waiting
 * throws the refusal it waited for: after a stop, isRequestLimit(err) says
 * that this request was not carried out.
 *
 * Make a new one for every action, so that no rest reaches the next.
 */
export function patiently(signal?: AbortSignal): <R>(request: () => Promise<R>) => Promise<R> {
  // The request that goes alone, as long as it rests or is on its way.
  let ahead: Promise<unknown> | null = null;
  let refusal: unknown;
  let refusedAt = -Infinity;
  let hopeless = false;

  const refused = (err: unknown) => {
    refusal = err;
    refusedAt = Date.now();
  };

  const askAgain = async <R>(request: () => Promise<R>): Promise<R> => {
    for (let rests = 0; rests < MAX_RESTS; rests++) {
      await rest(signal);
      if (signal?.aborted) throw refusal;
      try {
        return await request();
      } catch (err) {
        if (!isRequestLimit(err)) throw err;
        refused(err);
      }
    }
    hopeless = true;
    throw refusal;
  };

  return async (request) => {
    for (;;) {
      while (ahead) {
        await ahead.catch(() => {});
        if (signal?.aborted) throw refusal;
      }
      const sent = request();
      // Alone, until the last refusal is a rest and five seconds ago.
      if (!hopeless && Date.now() < refusedAt + 2 * REST_MS) ahead = sent;
      try {
        const answer = await sent;
        hopeless = false;
        return answer;
      } catch (err) {
        if (!isRequestLimit(err) || hopeless || signal?.aborted) throw err;
        refused(err);
      } finally {
        if (ahead === sent) ahead = null;
      }
      // Another one was refused at the same moment and asks already.
      if (ahead) continue;
      const again = askAgain(request);
      ahead = again;
      try {
        return await again;
      } finally {
        ahead = null;
      }
    }
  };
}
