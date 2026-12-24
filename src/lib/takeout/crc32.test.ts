// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { crc32 } from './crc32';
import { crcOf } from './zip-fixture';

const ascii = (s: string) => new TextEncoder().encode(s);

describe('crc32', () => {
  it('gives the published check values', () => {
    expect(crc32(ascii(''))).toBe(0);
    expect(crc32(ascii('123456789'))).toBe(0xcbf43926);
    expect(crc32(ascii('The quick brown fox jumps over the lazy dog'))).toBe(0x414fa339);
  });

  it('agrees with the bit-by-bit definition at every length, start and split', () => {
    const all = new Uint8Array(300).map((_, i) => (i * 73 + (i >> 3) * 151) & 0xff);
    for (let length = 0; length < 40; length++) {
      for (const from of [0, 1, 3, 8]) {
        const bytes = all.subarray(from, from + length);
        expect(crc32(bytes)).toBe(crcOf(bytes));
      }
    }
    const whole = crcOf(all);
    for (const cut of [0, 1, 7, 8, 9, 150, 299, 300]) {
      expect(crc32(all.subarray(cut), crc32(all.subarray(0, cut)))).toBe(whole);
    }
  });
});
