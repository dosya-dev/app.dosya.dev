import { describe, expect, it } from 'vitest';
import { buildPlan, missingParts, parsePartName, plainName, type Archive, type Plan } from './plan';
import type { ZipEntry } from './zip';

let crc = 1;
function entry(name: string, size = 10, sameAs?: ZipEntry): ZipEntry {
  return {
    name, isDir: name.endsWith('/'), size: sameAs?.size ?? size, storedSize: size, method: 0,
    localHeaderOffset: 0, crc32: sameAs?.crc32 ?? crc++, encrypted: false, mtime: null,
  };
}
const archive = (name: string, entries: ZipEntry[]): Archive => ({ file: { name, size: 1000 } as File, entries });

describe('buildPlan', () => {
  const beach = entry('Takeout/Google Photos/Photos from 2019/beach.jpg', 500);
  const parts = [
    archive('takeout-20261030T081200Z-001.zip', [
      entry('Takeout/archive_browser.html'),
      entry('Takeout/Google Photos/'),
      beach,
      entry('Takeout/Google Photos/Photos from 2019/beach.jpg.supplemental-metadata.json'),
      entry('Takeout/Google Photos/Photos from 2019/street.jpg', 300),
      entry('Takeout/Google Photos/Photos from 2019/street.jpg.json'),
      entry('Takeout/Google Photos/Holiday 2019/beach.jpg', 0, beach),
      entry('Takeout/Google Photos/Holiday 2019/beach.jpg.supplemental-metadata.json'),
      entry('Takeout/Google Photos/Holiday 2019/metadata.json'),
    ]),
    archive('takeout-20261030T081200Z-002.zip', [
      entry('Takeout/Google Photos/Photos from 2019/clip.mp4', 4000),
      entry('Takeout/Drive/Work/plan.docx', 70),
      entry('Takeout/Mail/All mail.mbox', 90),
    ]),
  ];

  it('keeps Google folder names under one Google Takeout folder and leaves the JSON behind', () => {
    const plan = buildPlan(parts);
    expect(plan.items.map((i) => `${i.dir}/${i.name}`)).toEqual([
      'Google Takeout/Drive/Work/plan.docx',
      'Google Takeout/Google Photos/Holiday 2019/beach.jpg',
      'Google Takeout/Google Photos/Photos from 2019/street.jpg',
      'Google Takeout/Google Photos/Photos from 2019/clip.mp4',
      'Google Takeout/Mail/All mail.mbox',
    ]);
    expect(plan).toMatchObject({ photos: 2, videos: 1, albums: 1, driveFiles: 1, otherFiles: 1, withSidecar: 2, duplicatesSkipped: 1 });
  });

  it('pairs a photo with its sidecar, even when the sidecar is in another part', () => {
    const split = [
      archive('takeout-x-001.zip', [entry('Takeout/Google Photos/Photos from 2020/a.jpg')]),
      archive('takeout-x-002.zip', [entry('Takeout/Google Photos/Photos from 2020/a.jpg.json')]),
    ];
    const [item] = buildPlan(split).items;
    expect(item.name).toBe('a.jpg');
    expect(item.sidecar?.archive).toBe(1);
    expect(item.sidecar?.entry.name).toBe('Takeout/Google Photos/Photos from 2020/a.jpg.json');
  });

  it('keeps every copy when album de-duplication is off', () => {
    const plan = buildPlan(parts, { dedupeAlbums: false });
    expect(plan.duplicatesSkipped).toBe(0);
    expect(plan.items.filter((i) => i.name === 'beach.jpg')).toHaveLength(2);
  });

  it('never treats an album named like a year as a year folder', () => {
    const p = buildPlan([archive('t.zip', [
      entry('Takeout/Google Photos/Summer 2019/x.jpg', 5),
      entry('Takeout/Google Photos/Summer 2019/x.jpg.json'),
      entry('Takeout/Google Photos/Summer 2019/metadata.json'),
      entry('Takeout/Google Photos/Photos from 2019/x.jpg', 5),
      entry('Takeout/Google Photos/Photos from 2019/x.jpg.json'),
    ])]);
    // Different CRCs: two different photos, both kept.
    expect(p.items).toHaveLength(2);
  });

  it.each([
    'other.jpg.json', 'other.jpg.supplemental-metadata.json', 'other.jpg.supplemental-metadata(1).json', 'IMG_20190714_093000123_HDR_PORTRAIT.jpg.supplem.json',
    // Cut so short that nothing of ".jpg" is left.
    'A very long holiday photo name from the beach a.json',
  ])('knows a year folder that holds the note of a photo in another zip: %s', (note) => {
    const plan = buildPlan([archive('takeout-x-001.zip', [...parts[0].entries, entry(`Takeout/Google Photos/Photos from 2019/${note}`)])]);
    expect(plan).toMatchObject({ photos: 2, albums: 1, duplicatesSkipped: 1 });
  });

  it('knows a year folder in which a note has the name of its photo without the ".jpg"', () => {
    const inYear = (name: string) => entry(`Takeout/Google Photos/Photos from 2003/${name}`, 5);
    const photo = inYear('20030616.jpg');
    const plan = buildPlan([archive('takeout-x-001.zip', [
      photo, inYear('20030616.json'), inYear('street.jpg'), inYear('street.jpg.json'),
      entry('Takeout/Google Photos/Trip/20030616.jpg', 5, photo), entry('Takeout/Google Photos/Trip/20030616.json'), entry('Takeout/Google Photos/Trip/metadata.json'),
    ])]);
    expect(plan.items.map((i) => i.dir.split('/').pop())).toEqual(['Photos from 2003', 'Trip']);
    expect(plan).toMatchObject({ photos: 2, albums: 1, duplicatesSkipped: 1 });
  });

  it.each(['metadata.json', 'metadata(1).json', 'Metadaten.json', 'métadonnées.json', 'メタデータ.json'])('knows an album by its own file, also when its name ends in a year: %s', (own) => {
    const photo = entry('Takeout/Google Photos/Summer 2019/x.jpg', 5);
    const plan = buildPlan([archive('takeout-x-001.zip', [
      photo, entry('Takeout/Google Photos/Summer 2019/x.jpg.json'), entry(`Takeout/Google Photos/Summer 2019/${own}`),
      entry('Takeout/Google Photos/Best of/x.jpg', 5, photo),
    ])]);
    expect(plan).toMatchObject({ photos: 2, albums: 2, duplicatesSkipped: 0 });
  });

  it('gives every item a key that survives choosing the same zips again, whatever they are called by then', () => {
    const a = buildPlan(parts).items.map((i) => i.key);
    expect(new Set(a).size).toBe(a.length);
    expect(buildPlan(parts).items.map((i) => i.key)).toEqual(a);
    const downloadedAgain = parts.map((p) => archive(p.file.name.replace('.zip', ' (1).zip'), p.entries));
    expect(buildPlan(downloadedAgain).items.map((i) => i.key)).toEqual(a);
  });

  it('gives a file another key once its size or its bytes are different', () => {
    const file = entry('Takeout/Drive/a.txt');
    const keyOf = (change: Partial<ZipEntry>) => buildPlan([archive('takeout-x-001.zip', [{ ...file, ...change }])]).items[0].key;
    expect(keyOf({})).toBe(keyOf({}));
    expect(new Set([keyOf({}), keyOf({ size: file.size + 1 }), keyOf({ crc32: file.crc32 + 1 })]).size).toBe(3);
  });
});

describe('two exports chosen together', () => {
  const [OCTOBER, NOVEMBER] = ['takeout-20261030T081200Z-1-001.zip', 'takeout-20261130T081200Z-1-001 (1).zip'];
  const october = archive(OCTOBER, [entry('Takeout/Drive/plan.txt', 7), entry('Takeout/Drive/old.txt'), entry('Takeout/Google Photos/Trip/a.jpg', 7), entry('Takeout/Google Photos/Trip/a.jpg.json', 7)]);
  const november = archive(NOVEMBER, [entry('Takeout/Drive/plan.txt', 8), entry('Takeout/Drive/new.txt'), entry('Takeout/Google Photos/Trip/a.jpg', 8), entry('Takeout/Google Photos/Trip/a.jpg.json', 8)]);

  it.each([
    ['the older one first, as the page lists them', [october, november]],
    ['the newer one first', [november, october]],
  ])('bring in both when they have other bytes, the newer one under the name: %s', (_, archives) => {
    const { items } = buildPlan(archives);
    expect(Object.fromEntries(items.map((i) => [i.name, archives[i.archive].file.name]))).toEqual({
      'plan.txt': NOVEMBER, 'plan (2026-10-30).txt': OCTOBER, 'new.txt': NOVEMBER, 'old.txt': OCTOBER, 'a.jpg': NOVEMBER, 'a (2026-10-30).jpg': OCTOBER,
    });
    // Each photo with the note of its own export.
    for (const [name, from] of [['a.jpg', november], ['a (2026-10-30).jpg', october]] as const) {
      const photo = items.find((i) => i.name === name)!;
      expect(photo).toMatchObject({ kind: 'photo', dir: 'Google Takeout/Google Photos/Trip', sidecar: { archive: photo.archive, entry: from.entries[3] } });
    }
    expect(new Set(items.map((i) => i.key)).size).toBe(6);
  });

  it('go by the order they are listed in when their names do not tell the date', () => {
    const [first, second] = ['backup a.zip', 'backup b.zip'].map((name, i) => archive(name, [entry('Takeout/Drive/plan.txt', i + 1)]));
    expect(buildPlan([first, second]).items.map((i) => [i.archive, i.name])).toEqual([[0, 'plan.txt'], [1, 'plan (backup b).txt']]);
    expect(buildPlan([second, first]).items.map((i) => [i.entry.size, i.name])).toEqual([[2, 'plan.txt'], [1, 'plan (backup a).txt']]);
  });

  it('bring in a file once that is the same in both', () => {
    const file = entry('Takeout/Drive/plan.txt', 7);
    const { items } = buildPlan([archive(OCTOBER, [file]), archive(NOVEMBER, [entry(file.name, 7, file)])]);
    expect(items.map((i) => [i.name, i.archive])).toEqual([['plan.txt', 1]]);
  });

  it('find a free name when the one with the date is taken as well', () => {
    const other = 'takeout-20261030T091500Z-1-001.zip';
    const plan = buildPlan([
      archive(OCTOBER, [entry('Takeout/Drive/plan.txt')]), archive(other, [entry('Takeout/Drive/plan.txt')]),
      archive(NOVEMBER, [entry('Takeout/Drive/plan.txt'), entry('Takeout/Drive/.env')]),
      archive('takeout-20261029T081200Z-1-001.zip', [entry('Takeout/Drive/.env')]),
    ]);
    expect(plan.items.map((i) => i.name)).toEqual(['plan.txt', 'plan (2026-10-30).txt', 'plan (2026-10-30 08.12.00).txt', '.env', '.env (2026-10-29)']);
    const taken = buildPlan([archive(OCTOBER, [entry('Takeout/Drive/plan.txt')]), archive(NOVEMBER, [entry('Takeout/Drive/plan.txt'), entry('Takeout/Drive/plan (2026-10-30).txt')])]);
    expect(taken.items.map((i) => i.name).sort()).toEqual(['plan (2026-10-30 08.12.00).txt', 'plan (2026-10-30).txt', 'plan.txt']);
  });

  it('keep a name within what dosya takes', () => {
    const long = `Takeout/Drive/${'n'.repeat(251)}.txt`;
    const names = buildPlan([archive(OCTOBER, [entry(long)]), archive(NOVEMBER, [entry(long)])]).items.map((i) => i.name);
    expect(names[1]).toMatch(/^n+ \(2026-10-30\)\.txt$/);
    expect(names.map((n) => n.length)).toEqual([255, 255]);
  });

  const TRIP = 'Takeout/Google Photos/Trip';
  const notesOf = (plan: Plan) => Object.fromEntries(plan.items.map((i) => [i.name, i.sidecar && [i.sidecar.archive, i.sidecar.entry.name.split('/').pop()]]));

  it('never give a photo the note of the other one, also when its own is missing or called something else', () => {
    const missing = buildPlan([
      archive(OCTOBER, [entry(`${TRIP}/a.jpg`), entry(`${TRIP}/b.jpg`), entry(`${TRIP}/b.jpg.json`)]),
      archive(NOVEMBER, [entry(`${TRIP}/a.jpg`), entry(`${TRIP}/a.jpg.supplemental-metadata.json`)]),
    ]);
    expect(notesOf(missing)).toEqual({ 'a.jpg': [1, 'a.jpg.supplemental-metadata.json'], 'a (2026-10-30).jpg': undefined, 'b.jpg': [0, 'b.jpg.json'] });
    const older = buildPlan([
      archive(OCTOBER, [entry(`${TRIP}/a.jpg`), entry(`${TRIP}/a.jpg.json`)]),
      archive(NOVEMBER, [entry(`${TRIP}/a.jpg`), entry(`${TRIP}/a.jpg.supplemental-metadata.json`)]),
    ]);
    expect(notesOf(older)).toEqual({ 'a.jpg': [1, 'a.jpg.supplemental-metadata.json'], 'a (2026-10-30).jpg': [0, 'a.jpg.json'] });
    // The photo itself is in a zip of November that is not chosen.
    const elsewhere = buildPlan([archive(OCTOBER, [entry(`${TRIP}/a.jpg`)]), archive(NOVEMBER, [entry(`${TRIP}/a.jpg.supplemental-metadata.json`)])]);
    expect(notesOf(elsewhere)).toEqual({ 'a.jpg': undefined });
  });

  it('pair a photo with its note across the zips of its export, and take the one of either for a photo that is the same in both', () => {
    const photo = entry(`${TRIP}/same.jpg`);
    const plan = buildPlan([
      archive(OCTOBER, [entry(`${TRIP}/a.jpg`), photo, entry(`${TRIP}/same.jpg.json`)]),
      archive(OCTOBER.replace('1-001', '2-001'), [entry(`${TRIP}/a.jpg.json`)]),
      archive(NOVEMBER, [entry(`${TRIP}/a.jpg.json`), entry(photo.name, 10, photo)]),
      archive(NOVEMBER.replace('1-001', '2-001'), [entry(`${TRIP}/a.jpg`)]),
    ]);
    expect(notesOf(plan)).toEqual({ 'a.jpg': [2, 'a.jpg.json'], 'a (2026-10-30).jpg': [1, 'a.jpg.json'], 'same.jpg': [0, 'same.jpg.json'] });
  });

  it('take the note in a renamed zip only when there is no doubt', () => {
    const plan = buildPlan([
      archive(OCTOBER, [entry(`${TRIP}/a.jpg`), entry(`${TRIP}/b.jpg`)]),
      archive('renamed.zip', [entry(`${TRIP}/a.jpg.json`), entry(`${TRIP}/b.jpg.json`), entry(`${TRIP}/b.jpg`)]),
    ]);
    expect(notesOf(plan)).toEqual({ 'a.jpg': [1, 'a.jpg.json'], 'b.jpg': undefined, 'b (renamed).jpg': [1, 'b.jpg.json'] });
  });

  it('leave out the year folder copy of either photo', () => {
    const [a, b] = [entry(`${TRIP}/a.jpg`), entry(`${TRIP}/a.jpg`)];
    const year = 'Takeout/Google Photos/Photos from 2019';
    const plan = buildPlan([
      archive(OCTOBER, [a, entry(`${TRIP}/a.jpg.json`), entry(`${year}/a.jpg`, 10, a), entry(`${year}/a.jpg.json`)]),
      archive(NOVEMBER, [b, entry(`${TRIP}/a.jpg.json`), entry(`${year}/a.jpg`, 10, b), entry(`${year}/a.jpg.json`)]),
    ]);
    expect(plan.items.map((i) => `${i.dir}/${i.name}`)).toEqual(['Google Takeout/Google Photos/Trip/a.jpg', 'Google Takeout/Google Photos/Trip/a (2026-10-30).jpg']);
    expect(plan).toMatchObject({ duplicatesSkipped: 2, albums: 1, withSidecar: 2 });
  });
});

describe('JSON files of the person\'s own', () => {
  const paths = ({ items }: Plan) => items.map((i) => `${i.dir}/${i.name}`);
  const PHOTOS = [entry('Takeout/Google Photos/Trip/a.jpg'), entry('Takeout/Google Photos/Trip/a.jpg.json'), entry('Takeout/Google Photos/Trip/metadata.json')];

  it('come in from Drive as well when a picture there has a note beside it', () => {
    const plan = buildPlan([archive('takeout-x-001.zip', [
      ...PHOTOS, entry('Takeout/Drive/cat.jpg'), entry('Takeout/Drive/cat.jpg.json'), entry('Takeout/Drive/budget.json'), entry('Takeout/Drive/Site/package.json'),
    ])]);
    expect(paths(plan)).toEqual([
      'Google Takeout/Drive/cat.jpg', 'Google Takeout/Drive/cat.jpg.json', 'Google Takeout/Drive/budget.json', 'Google Takeout/Drive/Site/package.json',
      'Google Takeout/Google Photos/Trip/a.jpg',
    ]);
    expect(plan).toMatchObject({ photos: 1, albums: 1, driveFiles: 4, otherFiles: 0, withSidecar: 1 });
  });

  it('are in Drive, where no folder is one of a year', () => {
    const invoice = entry('Takeout/Drive/Taxes 2022/invoice.pdf');
    const plan = buildPlan([archive('takeout-x-001.zip', [
      invoice, entry('Takeout/Drive/Invoices/invoice.pdf', 10, invoice), entry('Takeout/Drive/cat.jpg'), entry('Takeout/Drive/cat.jpg.json'),
    ])]);
    expect(plan).toMatchObject({ driveFiles: 4, duplicatesSkipped: 0 });
  });

  const EXPORT = [
    ...PHOTOS, entry('Takeout/Drive/Site/package.json'), entry('Takeout/Keep/Shopping.json'), entry('Takeout/Location History/Records.json'),
  ];
  const OWN = [
    'Google Takeout/Drive/Site/package.json', 'Google Takeout/Google Photos/Trip/a.jpg', 'Google Takeout/Keep/Shopping.json', 'Google Takeout/Location History/Records.json',
  ];

  it.each([
    ['a file at its top', 'takeout-20261030T081200Z-1-001.zip', 'beach.jpg', 'beach.jpg'],
    ['a folder of its own', 'takeout-20261030T081200Z-1-001.zip', 'Holiday/beach.jpg', 'Holiday/beach.jpg'],
    ['a file at its top, the export being called something else', 'From Google.zip', 'beach.jpg', 'beach.jpg'],
  ])('come in when another zip is chosen with the export, one with %s', (_, name, file, place) => {
    for (const other of ['holiday.zip', 'zebra.zip']) {
      const plan = buildPlan([archive(name, EXPORT), archive(other, [entry(file)])].sort((a, b) => a.file.name.localeCompare(b.file.name)));
      expect(paths(plan).sort()).toEqual([...OWN, `Google Takeout/${place}`].sort());
      expect(plan).toMatchObject({ photos: 1, albums: 1, driveFiles: 1, otherFiles: 3, withSidecar: 1 });
    }
  });

  it('come in, all to one place, when a part was unpacked and zipped again with something else in it', () => {
    const extra = '__MACOSX/Takeout/._Keep';
    expect(paths(buildPlan([archive('Takeout.zip', [...EXPORT, entry(extra)])])).sort()).toEqual([...OWN, `Google Takeout/${extra}`].sort());
    const parts = [archive('Takeout 2.zip', [...EXPORT, entry(extra)]), archive('Takeout.zip', [entry('Takeout/Keep/Ideas.json'), entry('Takeout/Google Photos/Trip/b.jpg')])];
    expect(paths(buildPlan(parts)).sort()).toEqual([
      ...OWN, `Google Takeout/${extra}`, 'Google Takeout/Google Photos/Trip/b.jpg', 'Google Takeout/Keep/Ideas.json',
    ].sort());
  });

  it('come in from a part that was renamed, too, next to one that was not', () => {
    const plan = buildPlan([archive('second part.zip', [entry('Takeout/Keep/Shopping.json')]), archive('takeout-20261030T081200Z-1-001.zip', PHOTOS), archive('zebra.zip', [entry('zebra.jpg')])]);
    expect(paths(plan)).toEqual(['Google Takeout/zebra.jpg', 'Google Takeout/Google Photos/Trip/a.jpg', 'Google Takeout/Keep/Shopping.json']);
  });

  it('are not taken for those of another zip that has a folder of the same name', () => {
    const plan = buildPlan([archive('takeout-20261030T081200Z-1-001.zip', [entry('Takeout/Drive/plan.json')]), archive('zebra.zip', [entry('Drive/plan.json'), entry('zebra.jpg')])]);
    expect(plan.items.map((i) => i.entry.name).sort()).toEqual(['Drive/plan.json', 'Takeout/Drive/plan.json', 'zebra.jpg']);
    expect(paths(plan).sort()).toEqual(['Google Takeout/Drive/plan (zebra).json', 'Google Takeout/Drive/plan.json', 'Google Takeout/zebra.jpg']);
  });

  it('are told from the notes of photos that are all in other zips', () => {
    const plan = buildPlan([archive('takeout-x-001.zip', [
      entry('Takeout/Google Photos/Trip/a.jpg.supplemental-metadata.json'), entry('Takeout/Google Photos/Trip/IMG_1.HEIC.supplemental-meta(1).json'), entry('Takeout/Google Photos/Trip/metadata.json'),
      entry('Takeout/Keep/Shopping.json'), entry('Takeout/Keep/cat.jpg.json'), entry('Takeout/Keep/cat.jpg.settings.json'),
      entry('Takeout/Drive/a.jpg.supplemental-metadata.json'),
    ])]);
    expect(paths(plan)).toEqual([
      'Google Takeout/Drive/a.jpg.supplemental-metadata.json', 'Google Takeout/Keep/Shopping.json', 'Google Takeout/Keep/cat.jpg.json', 'Google Takeout/Keep/cat.jpg.settings.json',
    ]);
  });
});

describe('parts', () => {
  it('reads the export and part from a Takeout file name', () => {
    expect(parsePartName('takeout-20261030T081200Z-001.zip')).toEqual({ exportId: '20261030T081200Z', part: 1 });
    // Google's current names: the first number is the part.
    expect(parsePartName('takeout-20261101T122519Z-3-001.zip')).toEqual({ exportId: '20261101T122519Z', part: 3, zip: 1 });
    expect(parsePartName('takeout-20261101T122519Z-12-002.zip')).toEqual({ exportId: '20261101T122519Z', part: 12, zip: 2 });
    expect(parsePartName('holiday.zip')).toBeNull();
  });

  it('names the parts missing below the highest one chosen', () => {
    expect(missingParts(['takeout-20261030T081200Z-001.zip', 'takeout-20261030T081200Z-002.zip', 'takeout-20261030T081200Z-004.zip']))
      .toEqual([{ exportId: '20261030T081200Z', part: 3 }]);
    expect(missingParts(['takeout-20261030T081200Z-002.zip'])).toEqual([{ exportId: '20261030T081200Z', part: 1 }]);
    expect(missingParts(['takeout-20261101T122519Z-3-001.zip', 'takeout-20261101T122519Z-4-001.zip']))
      .toEqual([{ exportId: '20261101T122519Z', part: 1 }, { exportId: '20261101T122519Z', part: 2 }]);
    expect(missingParts(['takeout-20261101T122519Z-1-001.zip', 'takeout-20261101T122519Z-2-001.zip'])).toEqual([]);
  });

  it('names the zips missing between those of one part', () => {
    const zip = (n: string) => `takeout-20261101T122519Z-${n}.zip`;
    expect(missingParts([zip('3-001'), zip('3-003')], [zip('1-001'), zip('2-001')])).toEqual([{ exportId: '20261101T122519Z', part: 3, zip: 2 }]);
    expect(missingParts([zip('1-001'), zip('1-003')], [zip('1-002')])).toEqual([]);
    expect(missingParts([zip('1-002'), zip('1-004'), zip('3-001')])).toEqual([
      { exportId: '20261101T122519Z', part: 1, zip: 1 }, { exportId: '20261101T122519Z', part: 1, zip: 3 }, { exportId: '20261101T122519Z', part: 2 },
    ]);
  });

  it.each([
    ['takeout-20261101T122519Z-3-001 (1).zip', 'takeout-20261101T122519Z-3-001.zip'],
    ['takeout-20261101T122519Z-3-001(12).zip', 'takeout-20261101T122519Z-3-001.zip'],
    ['takeout-20261101T122519Z-3-001-1.zip', 'takeout-20261101T122519Z-3-001.zip'],
    ['takeout-20261101T122519Z-3-001 2.zip', 'takeout-20261101T122519Z-3-001.zip'],
    ['takeout-20261030T081200Z-003 (1).ZIP', 'takeout-20261030T081200Z-003.ZIP'],
    ['takeout-20261030T081200Z-003-2.zip', 'takeout-20261030T081200Z-003.zip'],
  ])('sees the same zip in %s', (again, first) => {
    expect(plainName(again)).toBe(first);
    expect(parsePartName(again)).toMatchObject({ exportId: first.slice(8, 24), part: 3 });
  });

  it.each([
    'takeout-20261101T122519Z-3-001.zip', 'takeout-20261101T122519Z-100-001.zip', 'takeout-20261101T122519Z-3-012.zip', 'takeout-20261030T081200Z-003.zip',
    'Holiday (1).zip', 'Photos 2.zip', 'takeout 2.zip', 'takeout-photos 2024.zip', '',
  ])('takes nothing off a name no browser changed, and nothing off other zips: %s', (name) => {
    expect(plainName(name)).toBe(name);
  });

  it('does not miss a part an earlier import went through', () => {
    const [one, two, four] = [1, 2, 4].map((n) => `takeout-20261101T122519Z-${n}-001.zip`);
    expect(missingParts([four], [one, two])).toEqual([{ exportId: '20261101T122519Z', part: 3 }]);
    expect(missingParts([two.replace('.zip', ' (1).zip')], [one, four])).toEqual([{ exportId: '20261101T122519Z', part: 3 }]);
    // An export none of whose zips is chosen is not asked about.
    expect(missingParts(['takeout-20261212T101010Z-1-001.zip'], [four])).toEqual([]);
  });
});
