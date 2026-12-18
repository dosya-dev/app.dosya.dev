import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Every lazy component goes through lazyChunk / lazyChunkNamed
 * (lib/chunk-reload.ts), never React's `lazy` directly.
 *
 * After a deploy, a tab's stale chunk import resolves to `undefined` while the
 * recovery reload lands; a raw React.lazy then reads `.default` off it and the
 * shell crashes with "Cannot read properties of undefined (reading 'default')".
 * That happened on / through two raw lazy() prompts in the dashboard layout
 * (Sentry 167319809), months after every route had been converted. This keeps
 * a new one from slipping back in.
 */
const SRC = resolve(__dirname, '..');
const ALLOWED = new Set(['lib/chunk-reload.ts']);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sources(p);
    if (!/\.(ts|tsx)$/.test(e.name) || /\.test\.(ts|tsx)$/.test(e.name)) return [];
    return [p];
  });
}

describe('lazy components', () => {
  it('never use React.lazy directly', () => {
    const offenders: string[] = [];
    for (const file of sources(SRC)) {
      const rel = relative(SRC, file).split('\\').join('/');
      if (ALLOWED.has(rel)) continue;
      const text = readFileSync(file, 'utf8');
      const importsLazy = /import\s*\{[^}]*\blazy\b[^}]*\}\s*from\s*['"]react['"]/.test(text);
      if (importsLazy || /\bReact\.lazy\s*\(/.test(text)) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });
});
