/// <reference lib="webworker" />

import { renderThumb, type ThumbRequest } from './thumb-render';

self.onmessage = async (e: MessageEvent<ThumbRequest & { id: number }>) => {
  const { id, bytes, name, decoded } = e.data;
  try {
    const result = await renderThumb({ bytes, name, decoded });
    // The thumbnail's buffer moves back rather than being copied.
    self.postMessage({ id, result }, result.thumb ? [result.thumb.bytes.buffer as ArrayBuffer] : []);
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
