// @vitest-environment jsdom
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * What really leaves the browser, with the real SDK and the options the app
 * ships. Only the last step is a stand-in, which keeps the envelopes instead
 * of posting them, so nothing leaves this machine. An address keeps its path;
 * its query (what somebody typed into the search box, a share token, a
 * signature) and its fragment do not leave.
 */
const { sent, keep } = vi.hoisted(() => {
  const sent: string[] = [];
  const keep = () => ({
    send: async (envelope: unknown) => { sent.push(JSON.stringify(envelope)); return {}; },
    flush: async () => true,
  });
  return { sent, keep };
});

vi.mock('@sentry/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@sentry/react')>();
  return {
    ...actual,
    makeFetchTransport: keep,
    init: (options: Parameters<typeof actual.init>[0]) => actual.init({ transport: keep, ...options }),
  };
});

import * as Sentry from '@sentry/react';
import { initSentry, reportError } from './sentry';

const SEARCH = 'https://api.example.invalid/api/search?workspace_id=ws1&q=passport%20scan';

/** Every envelope that carried an item of this type. */
const envelopes = (type: string) => sent.filter((e) => e.includes(`{"type":"${type}"`));

beforeAll(async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
  vi.spyOn(Math, 'random').mockReturnValue(0.01); // one of the tenth that is measured
  window.history.replaceState({}, '', '/search?q=passport%20scan#key=secret-key');
  initSentry({ VITE_SENTRY_DSN: 'https://public@o0.example.invalid/1' }, false);

  await fetch(SEARCH);
  await fetch("/api/files?name=kaya's%20passport");
  window.history.pushState({}, '', '/folder/fld_1?name=passport#secret-anchor');
  console.warn(`Slow answer from ${SEARCH}`, { url: SEARCH });
  // An interaction is sent on its own, not inside a trace.
  Sentry.startInactiveSpan({
    name: 'button',
    op: 'ui.interaction.click',
    attributes: { 'url.full': window.location.href, 'sentry.exclusive_time': 12 },
    experimental: { standalone: true },
  }).end();
  reportError(new Error(`Could not read ${SEARCH}`), { page: window.location.href, search: '?q=passport' });
  // The trace of a page ends by itself after a second without news.
  await vi.waitFor(() => expect(envelopes('transaction').length).toBeGreaterThan(0), { timeout: 10_000 });
  await Sentry.flush(1000);
}, 20_000);

afterAll(async () => {
  await Sentry.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('what error tracking receives', () => {
  it.each(['event', 'transaction', 'span'])('an envelope with a %s holds no query and no fragment', (type) => {
    const found = envelopes(type);
    expect(found.length).toBeGreaterThan(0);
    for (const envelope of found) {
      expect(envelope).not.toMatch(/passport|secret|workspace_id/);
      expect(envelope).not.toMatch(/http\.query|http\.fragment|query_string/);
    }
  });

  it('keeps the paths', () => {
    const all = sent.join('\n');
    for (const path of ['/search', '/folder/fld_1', 'https://api.example.invalid/api/search', '/api/files']) expect(all).toContain(path);
    expect(all).toContain('Could not read https://api.example.invalid/api/search');
  });
});
