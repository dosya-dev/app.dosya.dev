/**
 * A tiny zip writer for tests: stored or deflated entries, optionally laid
 * out as Zip64 (the shape every 50 GB Takeout part has) so the reader's
 * Zip64 paths run against real bytes rather than hand-built records. An entry
 * can also be written damaged, the way a bad download or a bad disk leaves it.
 */
import { deflateRawSync } from 'node:zlib';

export interface FixtureEntry {
  name: string;
  data: Uint8Array | string;
  deflate?: boolean;
  /** Turns over one bit of the bytes as stored; every size and CRC still describes the good ones. */
  flip?: boolean;
  /** Records this CRC in place of the data's own. */
  crc?: number;
  /** Written as a stream: zeros in the local header, the real values after the data. */
  descriptor?: boolean;
  /** Only this entry has Zip64 sizes, as one over 4 GiB does in an ordinary archive. */
  zip64?: boolean;
}

const enc = new TextEncoder();

export function crcOf(data: Uint8Array): number {
  let c = ~0;
  for (const byte of data) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

class Out {
  parts: Uint8Array[] = [];
  length = 0;
  push(b: Uint8Array) { this.parts.push(b); this.length += b.length; }
  bytes(): Uint8Array {
    const out = new Uint8Array(this.length);
    let at = 0;
    for (const p of this.parts) { out.set(p, at); at += p.length; }
    return out;
  }
}

function le(size: number, value: number): Uint8Array {
  const b = new Uint8Array(size);
  const view = new DataView(b.buffer);
  if (size === 2) view.setUint16(0, value, true);
  else if (size === 4) view.setUint32(0, value >>> 0, true);
  else view.setBigUint64(0, BigInt(value), true);
  return b;
}
const cat = (...bs: Uint8Array[]) => { const o = new Out(); bs.forEach((b) => o.push(b)); return o.bytes(); };

export function makeZip(entries: FixtureEntry[], opts: { zip64?: boolean } = {}): Uint8Array {
  const out = new Out();
  const central = new Out();
  for (const e of entries) {
    const raw = typeof e.data === 'string' ? enc.encode(e.data) : e.data;
    const stored = e.deflate ? new Uint8Array(deflateRawSync(raw)) : raw.slice();
    const name = enc.encode(e.name);
    const crc = e.crc ?? crcOf(raw);
    const flags = 0x800 | (e.descriptor ? 8 : 0);
    const z64 = !!opts.zip64 || !!e.zip64;
    if (e.flip) stored[stored.length >> 1] ^= 1;
    const offset = out.length;
    const local = (value: number) => (e.descriptor ? 0 : value);
    out.push(cat(le(4, 0x04034b50), le(2, 20), le(2, flags), le(2, e.deflate ? 8 : 0), le(2, 0), le(2, 0x5021),
      le(4, local(crc)), le(4, local(stored.length)), le(4, local(raw.length)), le(2, name.length), le(2, 0), name, stored));
    if (e.descriptor) out.push(cat(le(4, 0x08074b50), le(4, crc), le(z64 ? 8 : 4, stored.length), le(z64 ? 8 : 4, raw.length)));
    // Zip64 here saturates all three fields so every branch of the extra-record walk runs.
    const extra = z64 ? cat(le(2, 0x0001), le(2, 24), le(8, raw.length), le(8, stored.length), le(8, offset)) : new Uint8Array(0);
    central.push(cat(le(4, 0x02014b50), le(2, 45), le(2, 45), le(2, flags), le(2, e.deflate ? 8 : 0), le(2, 0), le(2, 0x5021),
      le(4, crc), le(4, z64 ? 0xffffffff : stored.length), le(4, z64 ? 0xffffffff : raw.length),
      le(2, name.length), le(2, extra.length), le(2, 0), le(2, 0), le(2, 0), le(4, 0),
      le(4, z64 ? 0xffffffff : offset), name, extra));
  }
  const cdOffset = out.length;
  const cd = central.bytes();
  out.push(cd);
  if (opts.zip64) {
    const z64At = out.length;
    out.push(cat(le(4, 0x06064b50), le(8, 44), le(2, 45), le(2, 45), le(4, 0), le(4, 0),
      le(8, entries.length), le(8, entries.length), le(8, cd.length), le(8, cdOffset)));
    out.push(cat(le(4, 0x07064b50), le(4, 0), le(8, z64At), le(4, 1)));
    out.push(cat(le(4, 0x06054b50), le(2, 0), le(2, 0), le(2, 0xffff), le(2, 0xffff), le(4, 0xffffffff), le(4, 0xffffffff), le(2, 0)));
  } else {
    out.push(cat(le(4, 0x06054b50), le(2, 0), le(2, 0), le(2, entries.length), le(2, entries.length), le(4, cd.length), le(4, cdOffset), le(2, 0)));
  }
  return out.bytes();
}
