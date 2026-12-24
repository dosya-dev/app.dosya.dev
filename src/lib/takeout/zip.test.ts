// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { entryBlob, fileReader, readZipDirectory, ZipError } from './zip';
import { crcOf, makeZip, type FixtureEntry } from './zip-fixture';

const text = async (b: Blob) => new TextDecoder().decode(await b.arrayBuffer());

async function open(bytes: Uint8Array) {
  const blob = new Blob([bytes as BlobPart]);
  return { blob, entries: await readZipDirectory(fileReader(blob), blob.size) };
}

describe('takeout zip reader', () => {
  it.each([false, true])('lists entries and reads stored and deflated bytes (zip64 %s)', async (zip64) => {
    const json = JSON.stringify({ title: 'IMG_0001.jpg', photoTakenTime: { timestamp: '1563096600' } });
    const { blob, entries } = await open(makeZip([
      { name: 'Takeout/Google Photos/Photos from 2019/', data: '' },
      { name: 'Takeout/Google Photos/Photos from 2019/IMG_0001.jpg', data: 'JPEGBYTES' },
      { name: 'Takeout/Google Photos/Photos from 2019/IMG_0001.jpg.supplemental-metadata.json', data: json, deflate: true },
      { name: 'Takeout/Drive/Résumé.docx', data: 'DOCX' },
    ], { zip64 }));
    expect(entries.map((e) => [e.name, e.isDir, e.size])).toEqual([
      ['Takeout/Google Photos/Photos from 2019/', true, 0],
      ['Takeout/Google Photos/Photos from 2019/IMG_0001.jpg', false, 9],
      ['Takeout/Google Photos/Photos from 2019/IMG_0001.jpg.supplemental-metadata.json', false, json.length],
      ['Takeout/Drive/Résumé.docx', false, 4],
    ]);
    expect(entries[2].method).toBe(8);
    expect(await text(await entryBlob(blob, entries[1]))).toBe('JPEGBYTES');
    expect(await text(await entryBlob(blob, entries[2]))).toBe(json);
    expect(await text(await entryBlob(blob, entries[3]))).toBe('DOCX');
  });

  it('refuses a file that is not a zip, or a zip cut short by an unfinished download', async () => {
    const notZip = new Blob(['hello, this is not a zip archive at all']);
    await expect(readZipDirectory(fileReader(notZip), notZip.size)).rejects.toMatchObject({ code: 'not-zip' });
    const whole = makeZip([{ name: 'a.txt', data: 'abc' }]);
    const cut = new Blob([whole.slice(0, whole.length - 10) as BlobPart]);
    await expect(readZipDirectory(fileReader(cut), cut.size)).rejects.toBeInstanceOf(ZipError);
  });
});

describe('what the zip promises about a file is checked before its bytes are used', () => {
  const photo = new Uint8Array(3_000).map((_, i) => (i * 31) & 0xff);
  const one = async (entry: Partial<FixtureEntry>) => {
    const { blob, entries } = await open(makeZip([{ name: 'Takeout/a.jpg', data: photo, ...entry }, { name: 'Takeout/b.txt', data: 'next' }]));
    return entryBlob(blob, entries[0]);
  };

  it.each<[string, Partial<FixtureEntry>]>([
    ['stored', {}],
    ['stored, Zip64 sizes', { zip64: true }],
    ['stored, sizes written after the data', { descriptor: true }],
    ['deflated', { deflate: true }],
    ['deflated, sizes written after the data', { deflate: true, descriptor: true }],
  ])('gives an intact file and refuses the same file with one bit turned over (%s)', async (_, entry) => {
    expect(new Uint8Array(await (await one(entry)).arrayBuffer())).toEqual(photo);
    await expect(one({ ...entry, flip: true })).rejects.toMatchObject({ code: 'damaged' });
  });

  it('refuses a deflated file that inflates to the right size but not to the recorded CRC', async () => {
    await expect(one({ deflate: true, crc: crcOf(photo) ^ 1 })).rejects.toMatchObject({ code: 'damaged' });
  });

  it('refuses a file whose CRC was left at zero', async () => {
    await expect(one({ crc: 0 })).rejects.toMatchObject({ code: 'damaged' });
    await expect(one({ crc: 0, deflate: true })).rejects.toMatchObject({ code: 'damaged' });
  });

  it('reads the files whose CRC really is zero: an empty one, and one whose bytes happen to add up to it', async () => {
    const zero = new Uint8Array([0x9d, 0x0a, 0xd9, 0x6d]);
    expect(crcOf(zero)).toBe(0);
    expect((await one({ data: zero })).size).toBe(4);
    expect((await one({ data: '' })).size).toBe(0);
    expect((await one({ data: '', deflate: true })).size).toBe(0);
  });

  it('refuses a stored file whose two sizes disagree', async () => {
    const { blob, entries } = await open(makeZip([{ name: 'a.jpg', data: photo }]));
    await expect(entryBlob(blob, { ...entries[0], size: photo.length + 1 })).rejects.toMatchObject({ code: 'damaged' });
  });
});

describe('when the disk or the browser fails while a file is being read', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  const MB = 1024 * 1024;
  const photo = new Uint8Array(3_000).map((_, i) => (i * 31) & 0xff);

  /** The zip as the browser hands it over. `gone` says which offsets the disk refuses; `reads` notes the sizes asked for. */
  async function onDisk(entry: Partial<FixtureEntry> = {}, gone: (offset: number) => boolean = () => false) {
    const blob = new Blob([makeZip([{ name: 'Takeout/a.jpg', data: photo, ...entry }]) as BlobPart]);
    const entries = await readZipDirectory(fileReader(blob), blob.size);
    const reads: number[] = [];
    const refuse = () => { throw new DOMException('The requested file could not be read', 'NotReadableError'); };
    const slice = (from = 0, to = blob.size): Blob => Object.assign(blob.slice(from, to), {
      arrayBuffer: async () => { reads.push(to - from); return gone(from) ? refuse() : new Response(blob.slice(from, to)).arrayBuffer(); },
      stream: () => (gone(from) ? new ReadableStream({ pull: refuse }) : new Response(blob.slice(from, to)).body!),
    });
    return { file: Object.assign(blob.slice(), { slice }) as Blob, entry: entries[0], reads };
  }

  it('never holds more than 2 MB of a stored file, and hands over a slice of the zip', async () => {
    const video = new Uint8Array(5 * MB + 5).fill(7);
    const { file, entry, reads } = await onDisk({ data: video });
    const out = await entryBlob(file, entry);
    expect(reads).toEqual([30, 2 * MB, 2 * MB, MB + 5]);
    // Nothing was copied: its bytes are read from the zip when they are asked for.
    await out.arrayBuffer();
    expect(reads.at(-1)).toBe(video.length);
  });

  it.each([false, true])('says the zip cannot be read when it goes while a file is being checked (deflated %s)', async (deflate) => {
    let opened = false;
    const { file, entry } = await onDisk({ deflate }, () => { const was = opened; opened = true; return was; });
    await expect(entryBlob(file, entry)).rejects.toMatchObject({ code: 'unreadable' });
  });

  it.each([false, true])('blames the one file when only its bytes cannot be read (deflated %s)', async (deflate) => {
    const { file, entry } = await onDisk({ deflate }, (offset) => offset > 0);
    await expect(entryBlob(file, entry)).rejects.toMatchObject({ code: 'damaged' });
  });

  it('does not call a good file damaged when the browser has no room to inflate it', async () => {
    const { file, entry } = await onDisk({ deflate: true });
    // What Chrome does with a full disk: it gives up on the stream, early or at the very end.
    const blob = vi.spyOn(Response.prototype, 'blob');
    blob.mockImplementationOnce(async function (this: Response) { await this.body!.cancel(); throw new TypeError('Failed to fetch'); });
    await expect(entryBlob(file, entry)).rejects.toMatchObject({ code: 'no-room' });
    blob.mockImplementationOnce(async function (this: Response) { await this.arrayBuffer(); throw new TypeError('Failed to fetch'); });
    await expect(entryBlob(file, entry)).rejects.toMatchObject({ code: 'no-room' });
  });

  it('calls a file cut short damaged, also when the browser hides why it could not be inflated', async () => {
    const { file, entry } = await onDisk({ deflate: true });
    const cut = { ...entry, storedSize: entry.storedSize - 1 };
    await expect(entryBlob(file, cut)).rejects.toMatchObject({ code: 'damaged' });
    // Chrome gives the same words here as for a full disk.
    vi.spyOn(Response.prototype, 'blob').mockImplementationOnce(async function (this: Response) {
      await this.arrayBuffer().catch(() => {});
      throw new TypeError('Failed to fetch');
    });
    await expect(entryBlob(file, cut)).rejects.toMatchObject({ code: 'damaged' });
  });

  it('does not call a file damaged in a browser that cannot inflate it', async () => {
    const { file, entry } = await onDisk({ deflate: true });
    vi.stubGlobal('DecompressionStream', class { constructor() { throw new TypeError('Unsupported compression format: deflate-raw'); } });
    await expect(entryBlob(file, entry)).rejects.toMatchObject({ code: 'unsupported' });
  });

  it('reads an empty file written as deflated without a single byte', async () => {
    const { file, entry } = await onDisk({ data: '' });
    expect((await entryBlob(file, { ...entry, method: 8 })).size).toBe(0);
    await expect(entryBlob(file, { ...entry, method: 8, size: 5 })).rejects.toMatchObject({ code: 'damaged' });
  });
});
