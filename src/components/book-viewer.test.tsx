// The reader frame talks to the viewer over postMessage, and the book inside
// it is someone else's file. Strix: an externalLink message could make the
// trusted viewer open any URL (javascript:, data:...), and the bridge did not
// check the sender's origin. These pin who may talk to the viewer and what it
// will open.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderInLocale, type Rendered } from '../../tests/helpers/i18n-sweep';
import { BookViewer } from '@/components/book-viewer';

const URL_V2 = 'https://api.test/api/files/b1/raw?_t=2';
let shown: Rendered | null = null;
afterEach(() => { shown?.unmount(); shown = null; vi.restoreAllMocks(); });

async function mount() {
  shown = await renderInLocale(<BookViewer file={{ id: 'b1', name: 'Book.epub' }} rawUrl={URL_V2} />, 'en');
  const frame = shown.container.querySelector('[data-testid="book-frame"]') as HTMLIFrameElement;
  return frame.contentWindow!;
}

function send(data: unknown, source: Window, origin = window.location.origin) {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data), source, origin }));
  });
}

describe('BookViewer reader frame', () => {
  // Bounty (reader isolation): the frame shows untrusted books, so it is
  // sandboxed. allow-same-origin is required for the synchronous __dosya*
  // bridge; nothing beyond scripts is granted.
  it('sandboxes the reader frame to same-origin scripts only', async () => {
    await mount();
    const frame = shown!.container.querySelector('[data-testid="book-frame"]') as HTMLIFrameElement;
    expect(frame.getAttribute('src')).toBe('/reader/index.html');
    expect(frame.getAttribute('sandbox')!.split(/\s+/).sort()).toEqual(['allow-same-origin', 'allow-scripts']);
  });
});

describe('BookViewer', () => {
  it('reads the version it is told to', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('book'));
    const frame = await mount();
    Object.assign(frame, { __dosyaInit: () => {}, __dosyaChunk: () => {}, __dosyaOpen: async () => {} });
    send({ type: 'loaded' }, frame);
    expect(fetchMock).toHaveBeenCalledWith(URL_V2, { credentials: 'include' });
  });
});

describe('BookViewer message bridge', () => {
  it('opens an http(s) link the reader frame hands over', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const frame = await mount();
    send({ type: 'externalLink', href: 'https://example.test/page' }, frame);
    expect(open).toHaveBeenCalledWith('https://example.test/page', '_blank', 'noopener,noreferrer');
  });

  it.each([
    'javascript:alert(document.domain)',
    'JaVaScRiPt:alert(1)',
    ' javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'blob:https://app.dosya.dev/x',
    '/settings',
  ])('never opens %s from an externalLink message', async (href) => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const frame = await mount();
    send({ type: 'externalLink', href }, frame);
    expect(open).not.toHaveBeenCalled();
  });

  it('ignores a message from the frame window when its origin is not ours', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const frame = await mount();
    send({ type: 'externalLink', href: 'https://example.test/' }, frame, 'https://evil.test');
    send({ type: 'externalLink', href: 'https://example.test/' }, frame, 'null');
    expect(open).not.toHaveBeenCalled();
  });

  it('ignores a message from any window other than the reader frame', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    await mount();
    send({ type: 'externalLink', href: 'https://example.test/' }, window);
    expect(open).not.toHaveBeenCalled();
  });
});

describe('reader page host bridge', () => {
  // The page posts to its parent; a "*" target would hand every message to
  // whatever origin happens to embed it.
  it.each(['public/reader/reader.js', 'scripts/build-reader.mjs'])('%s never posts to a wildcard origin', (file) => {
    const src = readFileSync(resolve(__dirname, '../..', file), 'utf8');
    expect(src).toContain('window.ReactNativeWebView = {');
    expect(src).not.toMatch(/parent\.postMessage\([^)]*["']\*["']\)/);
  });
});
