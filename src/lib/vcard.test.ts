import { describe, it, expect } from 'vitest';
import { parseVCards, serializeVCards, applyEdits, type VEmail, type VPhone } from './vcard';

// A realistic single-contact vCard as an iPhone exports it (v3.0, CRLF).
const IPHONE_VCARD = [
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Doe;John;;;',
  'FN:John Doe',
  'ORG:Acme Inc.;',
  'TITLE:Product Lead',
  'TEL;type=CELL;type=VOICE;type=pref:+1 555 0134',
  'TEL;type=WORK;type=VOICE:+1 555 0199',
  'EMAIL;type=INTERNET;type=HOME;type=pref:john@acme.com',
  'item1.ADR;type=HOME;type=pref:;;123 Main St;Springfield;IL;62704;USA',
  'URL;type=pref:https\\://acme.com',
  'BDAY:1990-03-04',
  'NOTE:Met at conf.',
  'END:VCARD',
].join('\r\n');

describe('parseVCards', () => {
  it('extracts the full name, org and title', () => {
    const [c] = parseVCards(IPHONE_VCARD);
    expect(c.fullName).toBe('John Doe');
    expect(c.org).toBe('Acme Inc.');
    expect(c.title).toBe('Product Lead');
  });

  it('extracts phones with a friendly type label', () => {
    const [c] = parseVCards(IPHONE_VCARD);
    expect(c.phones).toMatchObject([
      { type: 'mobile', value: '+1 555 0134' },
      { type: 'work', value: '+1 555 0199' },
    ]);
  });

  it('extracts emails with type', () => {
    const [c] = parseVCards(IPHONE_VCARD);
    expect(c.emails).toMatchObject([{ type: 'home', value: 'john@acme.com' }]);
  });

  it('formats the address into a readable one-line string', () => {
    const [c] = parseVCards(IPHONE_VCARD);
    expect(c.addresses[0].value).toBe('123 Main St, Springfield, IL 62704, USA');
  });

  it('unescapes escaped characters in values (URL colon)', () => {
    const [c] = parseVCards(IPHONE_VCARD);
    expect(c.urls).toEqual(['https://acme.com']);
  });

  it('reads birthday and note', () => {
    const [c] = parseVCards(IPHONE_VCARD);
    expect(c.birthday).toBe('1990-03-04');
    expect(c.note).toBe('Met at conf.');
  });

  it('parses multiple contacts from one file', () => {
    const two = IPHONE_VCARD + '\r\n' + [
      'BEGIN:VCARD', 'VERSION:3.0', 'FN:Jane Smith', 'TEL:+1 555 7777', 'END:VCARD',
    ].join('\r\n');
    const cards = parseVCards(two);
    expect(cards).toHaveLength(2);
    expect(cards[1].fullName).toBe('Jane Smith');
  });

  it('unfolds soft-wrapped lines (RFC 6350: CRLF + one space removed)', () => {
    // Real folding splits mid-content; the leading space on each continuation is
    // the fold marker and is removed, reconstructing the exact original.
    const folded = [
      'BEGIN:VCARD', 'VERSION:3.0', 'FN:John Doe',
      'NOTE:This is a very long note that was fol',
      ' ded across three li',
      ' nes.',
      'END:VCARD',
    ].join('\r\n');
    const [c] = parseVCards(folded);
    expect(c.note).toBe('This is a very long note that was folded across three lines.');
  });

  it('decodes an embedded base64 photo into a data URL', () => {
    const withPhoto = [
      'BEGIN:VCARD', 'VERSION:3.0', 'FN:John Doe',
      'PHOTO;ENCODING=b;TYPE=JPEG:/9j/4AAQSkZJRgABAQ==',
      'END:VCARD',
    ].join('\r\n');
    const [c] = parseVCards(withPhoto);
    expect(c.photo?.dataUrl).toBe('data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==');
  });

  it('accepts an already-data-URL photo (v4 style)', () => {
    const withPhoto = [
      'BEGIN:VCARD', 'VERSION:4.0', 'FN:John Doe',
      'PHOTO:data:image/png;base64,iVBORw0KGgo=',
      'END:VCARD',
    ].join('\r\n');
    const [c] = parseVCards(withPhoto);
    expect(c.photo?.dataUrl).toBe('data:image/png;base64,iVBORw0KGgo=');
  });
});

describe('serializeVCards (round-trip)', () => {
  it('re-serializes an unedited card preserving all fields', () => {
    const cards = parseVCards(IPHONE_VCARD);
    const out = serializeVCards(cards);
    expect(out).toMatch(/^BEGIN:VCARD/);
    expect(out).toMatch(/\r\nEND:VCARD/);
    expect(out).toContain('FN:John Doe');
    expect(out).toContain('ORG:Acme Inc.');
    expect(out).toContain('TITLE:Product Lead');
    expect(out).toContain('+1 555 0134');
    expect(out).toContain('john@acme.com');
    expect(out).toContain('NOTE:Met at conf.');
    // re-parsing the output yields the same structured contact
    const [again] = parseVCards(out);
    expect(again.fullName).toBe('John Doe');
    expect(again.phones).toHaveLength(2);
    expect(again.note).toBe('Met at conf.');
  });

  it('folds an edited line longer than 75 octets, and leaves a long line of the file as it is', () => {
    const longNote = 'x'.repeat(200);
    const longName = 'y'.repeat(200);
    const [card] = parseVCards(['BEGIN:VCARD', 'VERSION:3.0', 'FN:A', `NOTE:${longNote}`, 'END:VCARD'].join('\r\n'));
    const out = serializeVCards([applyEdits(card, { fullName: longName })]);
    const lines = out.split('\r\n');
    expect(lines.filter((l) => Buffer.byteLength(l, 'utf8') > 75)).toEqual([`NOTE:${longNote}`]);
    // and both still round-trip
    expect(parseVCards(out)[0].note).toBe(longNote);
    expect(parseVCards(out)[0].fullName).toBe(longName);
  });
});

describe('applyEdits', () => {
  it('updates the name and keeps other fields intact', () => {
    const [c] = parseVCards(IPHONE_VCARD);
    const edited = applyEdits(c, { fullName: 'Johnny Doe' });
    expect(edited.fullName).toBe('Johnny Doe');
    const out = serializeVCards([edited]);
    expect(out).toContain('FN:Johnny Doe');
    expect(out).not.toContain('FN:John Doe');
    // untouched fields preserved
    expect(out).toContain('ORG:Acme Inc.');
    expect(out).toContain('NOTE:Met at conf.');
    expect(out).toContain('john@acme.com');
  });

  it('replaces phones (add/remove) and preserves emails', () => {
    const [c] = parseVCards(IPHONE_VCARD);
    const edited = applyEdits(c, {
      phones: [
        { type: 'mobile', value: '+1 555 0134' },
        { type: 'home', value: '+1 555 2222' },
      ],
    });
    expect(edited.phones).toHaveLength(2);
    const out = serializeVCards([edited]);
    expect(out).toContain('+1 555 2222');
    expect(out).not.toContain('+1 555 0199'); // old work number removed
    expect(out).toContain('john@acme.com');   // email untouched
  });

  it('updates emails without touching phones', () => {
    const [c] = parseVCards(IPHONE_VCARD);
    const edited = applyEdits(c, { emails: [{ type: 'work', value: 'jd@acme.com' }] });
    const out = serializeVCards([edited]);
    expect(out).toContain('jd@acme.com');
    expect(out).not.toContain('john@acme.com');
    expect(out).toContain('+1 555 0134'); // phones untouched
  });
});

// ── Saving ─────────────────────────────────────────────────
// The editor sends its whole form back, changed or not. A save may rewrite the
// lines the person edited and nothing else, in this contact or in any other.

interface Form { fullName: string; phones: VPhone[]; emails: VEmail[] }

function save(text: string, change: (form: Form) => Partial<Form> = () => ({}), at = 0): string {
  const cards = parseVCards(text);
  const { fullName, phones, emails } = cards[at];
  const form = { fullName, phones, emails };
  const edited = applyEdits(cards[at], { ...form, ...change(form) });
  return serializeVCards(cards.map((c, i) => (i === at ? edited : c)));
}
/** The rows with one of them changed, as typing in a field does it. */
const withRow = <T extends object>(rows: T[], i: number, patch: Partial<T>): T[] =>
  rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r));
const without = <T,>(rows: T[], i: number): T[] => rows.filter((_, idx) => idx !== i);

const APPLE = [
  'BEGIN:VCARD',
  'VERSION:3.0',
  'PRODID:-//Apple Inc.//iPhone OS 18.1//EN',
  'N:Doe;John;Q;Dr.;Jr.',
  'FN:John Doe',
  'NICKNAME:Johnny',
  'ORG:Acme Inc.;R&D',
  'TEL;type=CELL;type=VOICE;type=pref:+1 555 0134',
  'TEL;type=WORK;type=FAX:+1 555 0177',
  'item1.TEL;type=pref:+1 555 0199',
  'item1.X-ABLabel:Emergency',
  'EMAIL;type=INTERNET;type=HOME;type=pref:john@acme.com',
  'item2.EMAIL;type=INTERNET:john@school.edu',
  'item2.X-ABLabel:_$!<School>!$_',
  'item3.ADR;type=HOME;type=pref:;;123 Main St;Springfield;IL;62704;USA',
  'item3.X-ABADR:us',
  'NOTE:Folded where the phone folded it\\, not at seven',
  ' ty five characters.',
  'X-SOCIALPROFILE;type=twitter:https://twitter.com/x',
  'PHOTO;ENCODING=b;TYPE=JPEG:/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAA',
  ' AAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAQKADAAQ=',
  'a line that is no property',
  'END:VCARD',
  '',
].join('\r\n');

/** Quoted-printable the way Android writes it: every byte escaped, a soft line break after 23 of them. */
const qp = (text: string) =>
  [...new TextEncoder().encode(text)]
    .map((b, i) => `=${b.toString(16).toUpperCase().padStart(2, '0')}${(i + 1) % 23 === 0 ? '=\r\n' : ''}`)
    .join('');
const QP = 'CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE';

const ANDROID_NOTE = 'Первая строка заметки\nи вторая; с запятой, и "кавычками"';
const ANDROID = [
  'BEGIN:VCARD',
  'VERSION:2.1',
  `N;${QP}:${qp('Öztürk')};${qp('Özgür')};;;`,
  `FN;${QP}:${qp('Özgür Öztürk')}`,
  'TEL;CELL;PREF:+905551112233',
  'TEL;WORK:+902121112233',
  'EMAIL;HOME:ozgur@example.com',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:2.1',
  `N;${QP}:${qp('Константинопольский')};${qp('Иван')};;;`,
  `FN;${QP}:${qp('Иван Константинопольский')}`,
  'TEL;CELL:+79990001122',
  `ORG;${QP}:${qp('Общество с ограниченной ответственностью')}`,
  `ADR;HOME;${QP}:;;${qp('улица Ленина, дом 5')};${qp('Москва')};;101000;`,
  `NOTE;${QP}:${qp(ANDROID_NOTE.replace('\n', '\r\n'))}`,
  'PHOTO;ENCODING=BASE64;JPEG:/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgMCAgMDAwMEAw',
  ' MEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/',
  '',
  'END:VCARD',
  '',
].join('\r\n');

describe('Android exports (2.1, quoted-printable)', () => {
  it('shows names, company, address and note in readable form', () => {
    const [ozgur, ivan] = parseVCards(ANDROID);
    expect(ozgur.fullName).toBe('Özgür Öztürk');
    expect(ivan.fullName).toBe('Иван Константинопольский');
    expect(ivan.org).toBe('Общество с ограниченной ответственностью');
    expect(ivan.addresses[0].value).toBe('улица Ленина, дом 5, Москва, 101000');
    expect(ivan.note).toBe(ANDROID_NOTE);
  });

  it('reads the name from N when there is no full name line', () => {
    const [c] = parseVCards(['BEGIN:VCARD', 'VERSION:2.1', `N;${QP}:${qp('Константинопольский')};${qp('Иван')};;;`, 'END:VCARD'].join('\r\n'));
    expect(c.fullName).toBe('Иван Константинопольский');
  });

  it('a value that ends exactly at a soft line break leaves the next lines alone', () => {
    // 23 bytes: Android ends the value with "=" and writes an empty line after it.
    const name = 'Çağla Özgür Karacan';
    expect(new TextEncoder().encode(name)).toHaveLength(23);
    const file = ['BEGIN:VCARD', 'VERSION:2.1', `FN;${QP}:${qp(name)}`, 'TEL;CELL:+905551112233', 'END:VCARD', ''].join('\r\n');
    expect(file).toContain('=\r\n\r\nTEL');
    const [c] = parseVCards(file);
    expect(c.fullName).toBe(name);
    expect(c.phones).toHaveLength(1);
    expect(save(file)).toBe(file);
  });

  it('a truncated value never swallows the end of the contact or the next one', () => {
    const file = ['BEGIN:VCARD', 'VERSION:2.1', `FN;${QP}:=C3=96zg=`, 'END:VCARD', 'BEGIN:VCARD', 'VERSION:2.1', 'FN:Ada', 'END:VCARD', ''].join('\r\n');
    expect(parseVCards(file).map((c) => c.fullName)).toEqual(['Özg', 'Ada']);
    expect(save(file)).toBe(file);
  });

  it('reads other charsets, and text without one', () => {
    const cards = parseVCards([
      'BEGIN:VCARD', 'VERSION:2.1', 'FN;ENCODING=QUOTED-PRINTABLE;CHARSET=windows-1254:=DEule', 'END:VCARD',
      'BEGIN:VCARD', 'VERSION:2.1', 'FN;QUOTED-PRINTABLE:J=F6rg', 'END:VCARD',
      'BEGIN:VCARD', 'VERSION:2.1', 'FN;QUOTED-PRINTABLE;CHARSET=no-such-charset:=C5=9Eule', 'END:VCARD',
    ].join('\r\n'));
    expect(cards.map((c) => c.fullName)).toEqual(['Şule', 'Jörg', 'Şule']);
  });
});

describe('saving a contact', () => {
  const files: [string, string][] = [
    ['an iPhone export', APPLE],
    ['an Android export', ANDROID],
    ['a file with Unix line ends', APPLE.replace(/\r\n/g, '\n')],
    ['a file with old Mac line ends', APPLE.replace(/\r\n/g, '\r')],
    ['a file without a last line end', IPHONE_VCARD],
    ['a file cut off before the end of its contact', 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Ada\r\nTEL:1'],
    ['a contact without a version line', 'BEGIN:VCARD\r\nFN:Ada\r\nEND:VCARD\r\n'],
    ['a file with a byte order mark', `\uFEFF${APPLE}`],
    ['text around and between the contacts', `exported\r\n\r\n${APPLE}\r\n; next\r\n${APPLE}\r\n\r\n`],
    ['a contact that starts before the last one ended', `BEGIN:VCARD\r\nFN:Ada\r\nTEL:1\r\n${APPLE}`],
    ['an empty phone line', 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Ada\r\nTEL;TYPE=HOME:\r\nEND:VCARD\r\n'],
    ['lower case markers and a trailing space', 'begin:vcard \r\nversion:3.0\r\nfn:Ada\r\nend:vcard\r\n'],
    ['a cut-off value above a folded END line', `BEGIN:VCARD\r\nVERSION:2.1\r\nFN:Ada\r\nNOTE;${QP}:abc=\r\nEND:VCARD\r\n \r\n`],
  ];

  it.each(files)('nothing changed: %s comes back byte for byte', (_name, file) => {
    parseVCards(file).forEach((_, at) => expect(save(file, undefined, at)).toBe(file));
  });

  it.each(files)('a new name rewrites one line of %s', (_name, file) => {
    const at = parseVCards(file).length - 1;
    const out = save(file, () => ({ fullName: 'New Name' }), at);
    expect(parseVCards(out)[at].fullName).toBe('New Name');
    const changed = out.split(/\r\n|\r|\n/).filter((l) => /New Name|=4E=65=77|New=20/.test(l));
    expect(changed).toHaveLength(1);
    // Everything but that line is the file as it was.
    const start = out.indexOf(changed[0]);
    expect(file.startsWith(out.slice(0, start))).toBe(true);
    expect(file.endsWith(out.slice(start + changed[0].length))).toBe(true);
  });

  it('a new number keeps the line its group, its label and its parameters', () => {
    const out = save(APPLE, (f) => ({ phones: withRow(f.phones, 2, { value: '+1 555 0200' }) }));
    expect(out).toBe(APPLE.replace('item1.TEL;type=pref:+1 555 0199', 'item1.TEL;type=pref:+1 555 0200'));
    const first = save(APPLE, (f) => ({ phones: withRow(f.phones, 0, { value: '+1 555 0200' }) }));
    expect(first).toBe(APPLE.replace('+1 555 0134', '+1 555 0200'));
  });

  it('a new address or number in one Android contact leaves the other one alone', () => {
    const phone = save(ANDROID, (f) => ({ phones: withRow(f.phones, 0, { value: '+905559998877' }) }));
    expect(phone).toBe(ANDROID.replace('+905551112233', '+905559998877'));
    const email = save(ANDROID, (f) => ({ emails: withRow(f.emails, 0, { value: 'oz@example.com' }) }));
    expect(email).toBe(ANDROID.replace('ozgur@example.com', 'oz@example.com'));
  });

  it('a new name in an Android contact is written the way the file writes names', () => {
    const name = 'Özgür Öztürk Karadeniz, çok uzun bir isim; daha da uzun';
    const out = save(ANDROID, () => ({ fullName: name }));
    expect(parseVCards(out)[0].fullName).toBe(name);
    const before = ANDROID.slice(0, ANDROID.indexOf('FN;'));
    const after = ANDROID.slice(ANDROID.indexOf('TEL;CELL;PREF'));
    expect(out.startsWith(`${before}FN;${QP}:`)).toBe(true);
    expect(out.endsWith(after)).toBe(true);
    const written = out.slice(before.length, out.length - after.length);
    expect(written).toMatch(/^[\x20-\x7E\r\n]+$/);
    for (const line of written.trimEnd().split('\r\n')) expect(line.length).toBeLessThanOrEqual(76);
  });

  it('plain 2.1 text gets a charset only when it needs one', () => {
    const file = ['BEGIN:VCARD', 'VERSION:2.1', 'FN:Ada', 'EMAIL;INTERNET:ada@example.com', 'END:VCARD', ''].join('\r\n');
    expect(save(file, () => ({ fullName: 'Ada, B' }))).toBe(file.replace('FN:Ada', 'FN:Ada, B'));
    const out = save(file, () => ({ fullName: 'Şule' }));
    expect(out).toBe(file.replace('FN:Ada', `FN;${QP}:=C5=9Eule`));
    expect(parseVCards(out)[0].fullName).toBe('Şule');
  });

  it('text that no longer fits the old charset is written as UTF-8 and says so', () => {
    const file = ['BEGIN:VCARD', 'VERSION:2.1', 'FN;ENCODING=QUOTED-PRINTABLE;CHARSET=windows-1254:=DEule', 'END:VCARD', ''].join('\r\n');
    const out = save(file, () => ({ fullName: 'Şule Ö' }));
    expect(out).toContain('FN;ENCODING=QUOTED-PRINTABLE;CHARSET=UTF-8:=C5=9Eule=20=C3=96');
    expect(parseVCards(out)[0].fullName).toBe('Şule Ö');
  });

  it('a new type swaps one word of the line, however the file spells types', () => {
    const card = (tel: string) => `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Ada\r\n${tel}:1\r\nEND:VCARD\r\n`;
    const cases: [string, string, string][] = [
      ['TEL;type=CELL;type=VOICE;type=pref', 'home', 'TEL;type=HOME;type=VOICE;type=pref'],
      ['TEL;TYPE="voice,home";PREF=1', 'work', 'TEL;TYPE="voice,work";PREF=1'],
      ['TEL;CELL;PREF', 'work', 'TEL;WORK;PREF'],
      ['TEL;TYPE=HOME,VOICE', 'mobile', 'TEL;TYPE=CELL,VOICE'],
      ['item1.TEL;type=pref', 'fax', 'item1.TEL;type=pref;TYPE=FAX'],
      ['TEL', 'home', 'TEL;TYPE=HOME'],
      ['TEL;type=WORK;type=FAX', 'home', 'TEL;type=HOME;type=FAX'],
      ['TEL;type=WORK;type=FAX', 'fax', 'TEL;type=FAX'],
      ['TEL;TYPE=HOME,WORK', 'main', 'TEL;TYPE=MAIN'],
      ['TEL;type=CELL;type=VOICE', 'other', 'TEL;type=VOICE'],
      ['TEL;TYPE=PAGER', 'work', 'TEL;TYPE=WORK'],
    ];
    for (const [from, type, to] of cases) {
      const out = save(card(from), (f) => ({ phones: withRow(f.phones, 0, { type }) }));
      expect(out).toBe(card(to));
      expect(parseVCards(out)[0].phones[0].type).toBe(type);
    }
    const mail = (head: string) => card('TEL').replace('TEL:1', `${head}:a@example.com`);
    const out = save(mail('EMAIL;type=INTERNET;type=HOME;type=pref'), (f) => ({ emails: withRow(f.emails, 0, { type: 'work' }) }));
    expect(out).toBe(mail('EMAIL;type=INTERNET;type=WORK;type=pref'));
  });

  it('a removed row takes its own label along and nothing else', () => {
    const out = save(APPLE, (f) => ({ phones: without(f.phones, 2) }));
    expect(out).toBe(APPLE.replace('item1.TEL;type=pref:+1 555 0199\r\nitem1.X-ABLabel:Emergency\r\n', ''));
    // A label that another line still uses stays.
    const shared = APPLE.replace('item2.EMAIL', 'item1.EMAIL');
    expect(save(shared, (f) => ({ phones: without(f.phones, 2) })))
      .toBe(shared.replace('item1.TEL;type=pref:+1 555 0199\r\n', ''));
  });

  it('an emptied row is a removed row', () => {
    const out = save(APPLE, (f) => ({ phones: withRow(f.phones, 1, { value: '  ' }) }));
    expect(out).toBe(APPLE.replace('TEL;type=WORK;type=FAX:+1 555 0177\r\n', ''));
  });

  it('two lines with the same number are told apart', () => {
    const file = ['BEGIN:VCARD', 'VERSION:3.0', 'FN:Ada', 'TEL;TYPE=HOME;X-A=1:555', 'TEL;TYPE=HOME;X-A=2:555', 'END:VCARD', ''].join('\n');
    expect(save(file, (f) => ({ phones: without(f.phones, 0) }))).toBe(file.replace('TEL;TYPE=HOME;X-A=1:555\n', ''));
    expect(save(file, (f) => ({ phones: withRow(f.phones, 1, { value: '556' }) }))).toBe(file.replace('X-A=2:555', 'X-A=2:556'));
  });

  it('a new row goes below the others of its kind, with the line ends of the file', () => {
    const added = (f: Form) => ({ phones: [...f.phones, { type: 'home', value: ' +1 555 0300 ' }, { type: 'mobile', value: '' }] });
    expect(save(APPLE, added)).toBe(APPLE.replace('item1.TEL;type=pref:+1 555 0199\r\n', 'item1.TEL;type=pref:+1 555 0199\r\nTEL;TYPE=HOME:+1 555 0300\r\n'));
    const unix = APPLE.replace(/\r\n/g, '\n');
    expect(save(unix, added)).toBe(unix.replace('item1.TEL;type=pref:+1 555 0199\n', 'item1.TEL;type=pref:+1 555 0199\nTEL;TYPE=HOME:+1 555 0300\n'));
    // No phone yet: at the end of the contact, below the empty line that ends a 2.1 photo.
    const photo = ['BEGIN:VCARD', 'VERSION:2.1', 'FN:Ada', 'PHOTO;ENCODING=BASE64;JPEG:/9j/4AAQ', ' SkZJ', '', 'END:VCARD', ''].join('\r\n');
    const out = save(photo, added);
    expect(out).toBe(photo.replace('\r\n\r\nEND', '\r\n\r\nTEL;TYPE=HOME:+1 555 0300\r\nEND'));
    // The last line of a file that was cut off has no line end of its own yet.
    expect(save('BEGIN:VCARD\nVERSION:3.0\nFN:Ada', added)).toBe('BEGIN:VCARD\nVERSION:3.0\nFN:Ada\nTEL;TYPE=HOME:+1 555 0300\n');
  });

  it('a new row below the last line survives an edit of that line', () => {
    const mail = 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Ada\r\nEMAIL:a@example.com\r\nEND:VCARD\r\n';
    const phone = [{ type: 'mobile', value: '1' }];
    expect(save(mail, (f) => ({ phones: phone, emails: withRow(f.emails, 0, { value: 'b@example.com' }) })))
      .toBe(mail.replace('a@example.com\r\n', 'b@example.com\r\nTEL;TYPE=CELL:1\r\n'));
    const labelled = mail.replace('EMAIL:a@example.com\r\n', 'item1.EMAIL:a@example.com\r\nitem1.X-ABLabel:School\r\n');
    expect(save(labelled, () => ({ phones: phone, emails: [] })))
      .toBe(mail.replace('EMAIL:a@example.com\r\n', 'TEL;TYPE=CELL:1\r\n'));
  });

  it('a new row is not taken for the rest of a cut-off line above it', () => {
    const added = (f: Form) => ({ phones: [...f.phones, { type: 'home', value: '777' }] });
    const file = `BEGIN:VCARD\r\nVERSION:2.1\r\nFN:Ada\r\nNOTE;${QP}:abc=\r\nEND:VCARD\r\n`;
    // An empty line ends the value, as in the files Android writes.
    expect(save(file, added)).toBe(file.replace('abc=\r\n', 'abc=\r\n\r\nTEL;TYPE=HOME:777\r\n'));
    expect(parseVCards(save(file, added))[0]).toMatchObject({ note: 'abc', phones: [{ value: '777' }] });
    const cut = `BEGIN:VCARD\r\nVERSION:2.1\r\nFN:Ada\r\nNOTE;${QP}:abc=`;
    expect(parseVCards(save(cut, added))[0]).toMatchObject({ note: 'abc', phones: [{ value: '777' }] });
  });

  it('a name for a contact without one goes below its version line', () => {
    const file = 'BEGIN:VCARD\r\nVERSION:4.0\r\nTEL:1\r\nEND:VCARD\r\n';
    expect(save(file, () => ({ fullName: 'Ada' }))).toBe('BEGIN:VCARD\r\nVERSION:4.0\r\nFN:Ada\r\nTEL:1\r\nEND:VCARD\r\n');
    const structured = 'BEGIN:VCARD\r\nVERSION:3.0\r\nN:Doe;John;;;\r\nTEL:1\r\nEND:VCARD\r\n';
    expect(save(structured)).toBe(structured);
    expect(save(structured, () => ({ fullName: 'Ada' }))).toBe(structured.replace('N:Doe;John;;;\r\n', 'N:Doe;John;;;\r\nFN:Ada\r\n'));
  });

  it('an edited line is escaped and folded, and reads back as typed', () => {
    const name = `Doe, John; "the ${'long '.repeat(20)}one" \\ Şule`;
    const out = save(APPLE, () => ({ fullName: name }));
    expect(parseVCards(out)[0].fullName).toBe(name);
    expect(out).toContain('FN:Doe\\, John\\; "the long');
    for (const line of out.split('\r\n')) expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(76);
  });

  it('a number kept as a link stays a link, unless the new text is none', () => {
    const file = 'BEGIN:VCARD\r\nVERSION:4.0\r\nFN:Ada\r\nTEL;VALUE=uri;PREF=1;TYPE="voice,home":tel:+1-555-555-5555;ext=5555\r\nEND:VCARD\r\n';
    expect(save(file, (f) => ({ phones: withRow(f.phones, 0, { value: 'tel:+1-555-555-0000;ext=5555' }) })))
      .toBe(file.replace('5555;ext', '0000;ext'));
    expect(save(file, (f) => ({ phones: withRow(f.phones, 0, { value: '+1 555 0000' }) })))
      .toBe(file.replace(';VALUE=uri', '').replace('tel:+1-555-555-5555;ext=5555', '+1 555 0000'));
  });

  it('a quoted parameter keeps its colons and semicolons', () => {
    const file = 'BEGIN:VCARD\r\nVERSION:4.0\r\nFN:Ada\r\nTEL;X-LABEL="desk: left; by the door";TYPE=work:555\r\nEND:VCARD\r\n';
    expect(parseVCards(file)[0].phones[0]).toMatchObject({ type: 'work', value: '555' });
    expect(save(file, (f) => ({ phones: withRow(f.phones, 0, { value: '556' }) }))).toBe(file.replace(':555', ':556'));
    expect(save(file, (f) => ({ phones: withRow(f.phones, 0, { type: 'home' }) }))).toBe(file.replace('work', 'home'));
    expect(save(file, (f) => ({ phones: withRow(f.phones, 0, { type: 'other' }) }))).toBe(file.replace(';TYPE=work', ''));
    // In 2.1 the new text is quoted-printable, which goes on in more than one line.
    const old = file.replace('VERSION:4.0', 'VERSION:2.1');
    const long = 'Şule, the one by the door, and again Şule';
    expect(parseVCards(save(old, (f) => ({ phones: withRow(f.phones, 0, { value: long }) })))[0].phones[0].value).toBe(long);
    // A quote that never closes is just a character.
    const stray = 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Ada\r\nTEL;X-SIZE=6";TYPE=HOME:555\r\nEND:VCARD\r\n';
    expect(parseVCards(stray)[0].phones[0]).toMatchObject({ type: 'home', value: '555' });
    expect(save(stray, (f) => ({ phones: withRow(f.phones, 0, { type: 'work' }) }))).toBe(stray.replace('HOME', 'WORK'));
  });

  it('can be saved again and again', () => {
    const cards = parseVCards(ANDROID);
    let card = cards[0];
    card = applyEdits(card, { fullName: 'Özge', phones: without(card.phones, 0), emails: card.emails });
    card = applyEdits(card, { fullName: card.fullName, phones: [...card.phones, { type: 'home', value: '1' }], emails: card.emails });
    card = applyEdits(card, { fullName: 'Özgür Öztürk', phones: card.phones, emails: card.emails });
    const out = serializeVCards([card, cards[1]]);
    expect(parseVCards(out)[0].phones.map((p) => p.value)).toEqual(['+902121112233', '1']);
    expect(out.slice(out.indexOf('END:VCARD'))).toBe(ANDROID.slice(ANDROID.indexOf('END:VCARD')));
  });
});
