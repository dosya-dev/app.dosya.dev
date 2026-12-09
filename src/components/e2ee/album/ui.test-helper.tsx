/** Rendering helpers for the Vault album UI tests. */
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect } from 'vitest';
import { vaultAlbumContext } from '@/lib/vault-album/context';
import type { PhotoIndexEntry } from '@/lib/vault-album/format.generated';
import type { FakeSpace } from '@/lib/vault-album/fake-ops.test-helper';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

export async function render(node: ReactNode, wrap?: (n: ReactNode) => ReactNode): Promise<HTMLDivElement> {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const inner = <QueryClientProvider client={qc}>{node}</QueryClientProvider>;
  await act(async () => {
    root!.render(wrap ? wrap(inner) : inner);
  });
  await flush();
  return container;
}

export function cleanup() {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  document.body.innerHTML = '';
}

export async function flush() {
  await act(async () => {
    for (let i = 0; i < 15; i++) {
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
    }
  });
}

export async function until(cond: () => boolean) {
  for (let i = 0; i < 40 && !cond(); i++) await flush();
  expect(cond()).toBe(true);
}

export async function click(el: Element | null | undefined) {
  expect(el).toBeTruthy();
  await act(async () => {
    el!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await flush();
}

export async function key(el: Element, k: string, extra: KeyboardEventInit = {}) {
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra }));
  });
  await flush();
}

/** Set an input/textarea value the way React sees typing. */
export async function typeInto(el: Element, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

export const $ = (sel: string) => document.body.querySelector(sel);
export const $$ = (sel: string) => [...document.body.querySelectorAll(sel)];
export const byText = (text: string, sel = 'button') => $$(sel).find((b) => b.textContent?.includes(text)) ?? null;

/**
 * Put photos into the open Space (files under '' and index entries matching
 * their refs), with a thumbnail file unless `thumb: false`.
 */
export async function seedPhotos(space: FakeSpace, photos: { takenAt: number; thumb?: boolean; lat?: number; lng?: number }[]): Promise<PhotoIndexEntry[]> {
  const ctx = vaultAlbumContext()!;
  const out: PhotoIndexEntry[] = [];
  for (const [i, p] of photos.entries()) {
    const fileId = space.addFile('', `p${i}.jpg`);
    const ref = space.folders.get('')!.get(fileId)!.entry.contentRef.slice(0, 16);
    const thumb = p.thumb === false ? null : await ctx.store.putThumb(fileId, ref, new Uint8Array([i]), 'webp');
    const e: PhotoIndexEntry = { fileId, folderId: '', ref, taken_at: p.takenAt, w: 4, h: 3, kind: 'image', thumb };
    if (p.lat !== undefined && p.lng !== undefined) { e.lat = p.lat; e.lng = p.lng; }
    out.push(e);
  }
  await ctx.store.addIndexEntries(out);
  return out;
}
