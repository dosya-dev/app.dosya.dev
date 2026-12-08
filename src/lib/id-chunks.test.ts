import { describe, it, expect } from 'vitest';
import { idChunks, MAX_IDS_PER_REQUEST } from './id-chunks';

describe('idChunks', () => {
  it('cuts 501 ids into 500 + 1, order kept', () => {
    const ids = Array.from({ length: 501 }, (_, i) => `f${i}`);
    const parts = idChunks(ids);
    expect(MAX_IDS_PER_REQUEST).toBe(500);
    expect(parts.map((p) => p.length)).toEqual([500, 1]);
    expect(parts.flat()).toEqual(ids);
  });

  it('keeps a small list whole and an empty one empty', () => {
    expect(idChunks(['a', 'b'])).toEqual([['a', 'b']]);
    expect(idChunks([])).toEqual([]);
  });
});
