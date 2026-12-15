import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// The CSP lives in a static Pages headers file, so no browser-less test can
// observe it being enforced - jsdom ignores CSP entirely. That gap shipped a
// real production bug: OfficePreview frames a blob: URL it builds from the
// preview-pdf response, and frame-src did not allow blob:, so every office
// preview was blocked at the browser. These assertions pin the directives the
// app actually depends on at runtime.
const HEADERS = readFileSync(resolve(__dirname, '../../public/_headers'), 'utf8');

/** The _headers file as rules: a path line, then its indented header lines. */
function rules(): { path: string; lines: string[] }[] {
  const out: { path: string; lines: string[] }[] = [];
  for (const raw of HEADERS.split('\n')) {
    if (raw.startsWith('#') || raw.trim() === '') continue;
    if (/^\S/.test(raw)) out.push({ path: raw.trim(), lines: [] });
    else out.at(-1)?.lines.push(raw.trim());
  }
  return out;
}

function cspOf(path: string): string {
  const line = rules().find((r) => r.path === path)?.lines.find((l) => l.startsWith('Content-Security-Policy:'));
  return line?.slice('Content-Security-Policy:'.length).trim() ?? '';
}

const CSP = cspOf('/*');

function directive(name: string): string {
  const match = CSP.match(new RegExp(`${name} ([^;]*)`));
  return match ? match[1] : '';
}

describe('web CSP invariants', () => {
  // Google Analytics loads only after the banner's analytics choice (lib/analytics.ts),
  // but once it does, the tag and its collection endpoints must be allowed or
  // every consented visit silently reports nothing.
  it('allows the consented Google Analytics tag and its collection hosts, narrowly', () => {
    expect(directive('script-src')).toContain('https://www.googletagmanager.com');
    expect(directive('connect-src')).toContain('https://*.google-analytics.com');
    expect(directive('connect-src')).toContain('https://*.analytics.google.com');
    expect(directive('connect-src')).toContain('https://www.google.com');
    expect(directive('connect-src')).not.toContain('https://*.google.com');
    expect(CSP).not.toContain('googlesyndication');
  });

  it('allows framing blob: URLs (office preview builds one from the pdf response)', () => {
    expect(directive('frame-src')).toContain('blob:');
  });

  it('allows the document server for the editor iframe and its api.js', () => {
    expect(directive('frame-src')).toContain('https://docs.dosya.dev');
    expect(directive('connect-src')).toContain('https://docs.dosya.dev');
  });

  // Bounty: api.js runs in app.dosya.dev, where users are signed in. Granting
  // the whole docs.dosya.dev host script authority meant any file a write bug
  // on that host could place became script here. Only the loader is allowed.
  it('grants script-src to the ONLYOFFICE api.js file only, never the whole docs host', () => {
    const sources = directive('script-src').split(/\s+/);
    expect(sources).toContain('https://docs.dosya.dev/web-apps/apps/api/documents/api.js');
    expect(sources).not.toContain('https://docs.dosya.dev');
    expect(sources).not.toContain('https://docs.dosya.dev/');
    expect(sources.filter((s) => s.includes('docs.dosya.dev'))).toHaveLength(1);
  });

  it('keeps the api origin reachable for fetches and framed raw files', () => {
    expect(directive('connect-src')).toContain('https://api.dosya.dev');
    expect(directive('frame-src')).toContain('https://api.dosya.dev');
  });

  // Audio and video elements load from the api origin. Without an explicit
  // media-src they fall back to default-src 'self' and every play is blocked
  // at the browser with "Loading media from ... violates ... default-src".
  // Nothing in a build or a jsdom test can see this.
  it('allows media from the api origin, explicitly', () => {
    expect(CSP).toContain('media-src');
    expect(directive('media-src')).toContain('https://api.dosya.dev');
  });

  it('allows media from blob: and self, for locally produced sources', () => {
    expect(directive('media-src')).toContain('blob:');
    expect(directive('media-src')).toContain("'self'");
  });

  // The Vault (E2EE Spaces) PUTs and GETs encrypted chunks straight against
  // the R2 S3 endpoint with presigned URLs (apps/api/src/pages/api/e2ee/
  // chunk-upload-url.ts). Bucket CORS was right and the presign was right,
  // and every upload still died as "TypeError: Failed to fetch": connect-src
  // did not list the R2 host, so the browser refused the request before it
  // left the page. Explicit account hosts, not *.r2.cloudflarestorage.com, so
  // an injected script cannot exfiltrate to a foreign R2 account. The EU
  // jurisdiction bucket lives on its own hostname (lib/r2-buckets.ts).
  it('allows presigned R2 chunk fetches for the Vault, on both R2 hostnames', () => {
    expect(directive('connect-src')).toContain('https://0b25394b353c95a526538e19706809e8.r2.cloudflarestorage.com');
    expect(directive('connect-src')).toContain('https://0b25394b353c95a526538e19706809e8.eu.r2.cloudflarestorage.com');
    expect(directive('connect-src')).not.toContain('*.r2.cloudflarestorage.com');
  });

  // Cloudflare Web Analytics is auto-injected at the edge for this zone: a
  // <script src="https://static.cloudflareinsights.com/beacon.min.js/..."> that
  // then POSTs to https://cloudflareinsights.com/cdn-cgi/rum. Neither host was
  // allowed, so the app had no browser analytics at all while every build and
  // test stayed green. These are the two hosts Cloudflare documents for it
  // (developers.cloudflare.com/fundamentals/reference/policies-compliances/
  // content-security-policies/).
  it('allows the Cloudflare Web Analytics beacon and its RUM endpoint', () => {
    expect(directive('script-src')).toContain('https://static.cloudflareinsights.com');
    expect(directive('connect-src')).toContain('https://cloudflareinsights.com');
  });

  // Crash reports are a fetch from the browser to the Sentry ingest host
  // (src/lib/sentry.ts). Nothing in a build or a jsdom test can see a CSP
  // refusal; the error page would keep saying "We've been notified" while
  // every report died at the browser.
  it('allows crash reports to reach the Sentry ingest host, and only that host', () => {
    expect(directive('connect-src')).toContain('https://o4512130123825152.ingest.de.sentry.io');
    expect(directive('connect-src')).not.toContain('*.sentry.io');
  });
});

// Bounty (reader isolation): /reader/index.html renders untrusted books as
// same-origin blob: chapter documents, which inherit the reader page's policy.
// It used to get only the global policy above (the build had dropped the
// page's own meta CSP), so a book's chapter ran under a script-src that
// allows third-party hosts and a connect-src that reaches the api.
describe('reader CSP', () => {
  const READER = cspOf('/reader/*');
  const reader = (name: string) => READER.match(new RegExp(`(?:^|; )${name} ([^;]*)`))?.[1] ?? '';
  const readerRule = () => rules().find((r) => r.path === '/reader/*');

  it('replaces the inherited policy for /reader/* instead of adding to it', () => {
    const rule = readerRule();
    expect(rule).toBeDefined();
    // Rules add up in file order; without the detach the browser would get two
    // policies joined into one header value.
    const lines = rule!.lines;
    const detach = lines.indexOf('! Content-Security-Policy');
    const set = lines.findIndex((l) => l.startsWith('Content-Security-Policy:'));
    expect(detach).toBeGreaterThanOrEqual(0);
    expect(set).toBeGreaterThan(detach);
    // A detach only removes what EARLIER rules set, so this must follow /*.
    const order = rules().map((r) => r.path);
    expect(order.indexOf('/reader/*')).toBeGreaterThan(order.indexOf('/*'));
  });

  it('is strict: no third-party host, no inline or eval script, nothing to the api', () => {
    expect(reader('default-src')).toBe("'none'");
    expect(reader('script-src')).toBe("'self'");
    expect(READER).not.toMatch(/https?:|wss?:/);
    expect(READER).not.toContain("'unsafe-eval'");
    expect(READER).not.toContain("'wasm-unsafe-eval'");
    expect(reader('script-src')).not.toContain("'unsafe-inline'");
    expect(reader('object-src')).toBe("'none'");
    expect(reader('base-uri')).toBe("'none'");
    expect(reader('form-action')).toBe("'none'");
  });

  it('keeps what foliate needs: blob: chapters, book styles, fonts, images, media', () => {
    expect(reader('frame-src')).toBe('blob:');
    expect(reader('style-src')).toContain('blob:');
    expect(reader('style-src')).toContain("'unsafe-inline'");
    for (const d of ['img-src', 'font-src', 'media-src']) {
      expect(reader(d)).toContain('blob:');
      expect(reader(d)).toContain('data:');
    }
    // sanitize.ts reads each chapter blob back before it is framed.
    expect(reader('connect-src')).toBe('blob:');
  });

  it('can still be framed by the app itself, and only by it', () => {
    expect(reader('frame-ancestors')).toBe("'self'");
  });

  it('matches the meta policy the reader page carries (header adds frame-ancestors only)', () => {
    const page = readFileSync(resolve(__dirname, '../../public/reader/index.html'), 'utf8');
    const meta = /<meta\s+http-equiv=["']Content-Security-Policy["']\s+content=(["'])(.*?)\1/i.exec(page)?.[2];
    expect(meta).toBeTruthy();
    expect(READER).toBe(`${meta}; frame-ancestors 'self'`);
  });
});
