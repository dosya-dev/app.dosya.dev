import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { READER_CSP, READER_CSP_HEADER, READER_TEMPLATE, readerTemplateProblems } from './reader-template.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const BUILT = readFileSync(join(root, 'public/reader/index.html'), 'utf8');

// Bounty (reader isolation): build-reader.mjs regenerated public/reader/
// index.html WITHOUT the strict meta CSP the source page carried, so the
// reader - and every untrusted blob: chapter it creates - ran under the app's
// global policy. These pin the page and the guard that now refuses to write it.
describe('reader page CSP', () => {
  it('the template passes its own guard', () => {
    expect(readerTemplateProblems(READER_TEMPLATE)).toEqual([]);
  });

  it('the committed public/reader/index.html is exactly the template', () => {
    expect(BUILT).toBe(READER_TEMPLATE);
    expect(BUILT).toContain(`<meta http-equiv="Content-Security-Policy" content="${READER_CSP}">`);
  });

  it('is strict', () => {
    expect(READER_CSP).toContain("default-src 'none'");
    expect(READER_CSP).toContain("script-src 'self';");
    expect(READER_CSP).not.toMatch(/https?:|'unsafe-eval'/);
    expect(READER_CSP).toContain("object-src 'none'");
    expect(READER_CSP).toContain("base-uri 'none'");
    // A meta policy cannot carry frame-ancestors; only the header form does.
    expect(READER_CSP).not.toContain('frame-ancestors');
    expect(READER_CSP_HEADER).toBe(`${READER_CSP}; frame-ancestors 'self'`);
  });

  it('the guard refuses a page without the meta policy', () => {
    const stripped = READER_TEMPLATE.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\n/, '');
    expect(stripped).not.toBe(READER_TEMPLATE);
    expect(readerTemplateProblems(stripped).join(' ')).toMatch(/no <meta http-equiv/);
  });

  it('the guard refuses a weakened meta policy', () => {
    const weak = READER_TEMPLATE.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'");
    expect(readerTemplateProblems(weak).join(' ')).toMatch(/not READER_CSP/);
  });

  it('the guard refuses an inline script, and a policy placed after what it governs', () => {
    expect(readerTemplateProblems(READER_TEMPLATE.replace('<body>', '<body><script>1</script>')).join(' '))
      .toMatch(/inline <script>/);
    const late = READER_TEMPLATE
      .replace(/(<meta http-equiv="Content-Security-Policy"[^>]*>\n)/, '')
      .replace('</head>', `<meta http-equiv="Content-Security-Policy" content="${READER_CSP}">\n</head>`);
    expect(readerTemplateProblems(late).join(' ')).toMatch(/must come before/);
  });
});
