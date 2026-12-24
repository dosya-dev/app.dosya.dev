// Minimal, dependency-free vCard (.vcf) parser/serializer for the contact viewer.
// Every property keeps its own text exactly as the file has it, folds and line
// end included, and a card keeps the text around its properties. Saving only
// puts those texts back together, so a line nobody edited never changes.

export interface VProp {
  name: string;                        // base name, uppercased (group stripped), e.g. "TEL"; '' for a line that is no property
  group: string | null;               // "item1" for grouped lines, else null
  params: Record<string, string[]>;   // uppercased keys → values
  head: string;                        // everything before the colon, as in the source
  value: string;                       // as in the source (escaped, encoded), folds removed
  raw: string;                         // the line as it stands in the file, folds and line end included
}

/** `line` is the property a row was read from (its index in `props`); a row the person added has none. */
export interface VPhone { type: string; value: string; line?: number; }
export interface VEmail { type: string; value: string; line?: number; }
export interface VAddress { type: string; value: string; }

export interface ParsedVCard {
  fullName: string;
  org: string | null;
  title: string | null;
  phones: VPhone[];
  emails: VEmail[];
  addresses: VAddress[];
  urls: string[];
  birthday: string | null;
  note: string | null;
  photo: { dataUrl: string } | null;
  props: VProp[];
  lead: string;                        // text above the first property: the BEGIN line and anything before it
  tail: string;                        // the END line and what follows it, up to the next card
}

const CRLF = '\r\n';

// ── text escaping ──────────────────────────────────────────
function unescapeText(s: string): string {
  return s.replace(/\\([\\nN,;:])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
}
// A comma has no special meaning in v2.1, and its readers would show the backslash.
function escapeText(s: string, v21: boolean): string {
  const out = s.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/;/g, '\\;');
  return v21 ? out : out.replace(/,/g, '\\,');
}

// ── quoted-printable (vCard 2.1, what Android exports) ─────
const isQuotedPrintable = (params: VProp['params']) => !!params.ENCODING?.some((v) => v.toUpperCase() === 'QUOTED-PRINTABLE');

function decodeBytes(bytes: Uint8Array, charset?: string): string {
  if (charset) {
    try { return new TextDecoder(charset).decode(bytes); } catch { /* not a charset the browser knows */ }
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}
// Only ASCII belongs in quoted-printable; a file that has more in it keeps it.
function decodeQuotedPrintable(s: string, charset?: string): string {
  return s.replace(/[^\u0080-\uFFFF]+/g, (run) => {
    const bytes = run.replace(/=([0-9A-F]{2})|=$/gi, (_, hex?: string) => (hex ? String.fromCharCode(parseInt(hex, 16)) : ''));
    return decodeBytes(Uint8Array.from(bytes, (c) => c.charCodeAt(0)), charset);
  }).replace(/\r\n?/g, '\n');
}

// What a value says, for the screen.
function textOf(p: VProp, value = p.value): string {
  const text = unescapeText(value);
  return isQuotedPrintable(p.params) ? decodeQuotedPrintable(text, p.params.CHARSET?.[0]) : text;
}
// Split a structured value (N, ORG, ADR) on unescaped ';', then decode each part.
function splitStructured(p: VProp): string[] {
  return p.value.split(/(?<!\\);/).map((part) => textOf(p, part));
}

// ── lines ──────────────────────────────────────────────────
interface Line { raw: string; text: string }

// One entry per property. A property goes on in the next line of the file when
// that one starts with a space or tab (a fold), or when it is quoted-printable
// and breaks off with "=": then the next line counts from its first character.
// A BEGIN or END line is never the rest of a property, even after a cut-off one.
function splitLines(text: string): Line[] {
  const lines: { raw: string[]; text: string[] }[] = [];
  let quoted = false;
  for (const raw of text.match(/[^\r\n]*(?:\r?\r?\n|\r)|[^\r\n]+$/g) ?? []) {
    const line = raw.replace(/[\r\n]+$/, '');
    const cur = lines[lines.length - 1];
    const last = cur ? cur.text[cur.text.length - 1] : '';
    if (cur && quoted && last.endsWith('=') && !/^\s*(BEGIN|END):VCARD\s*$/i.test(line)) {
      cur.text[cur.text.length - 1] = last.slice(0, -1);
      cur.text.push(line);
      cur.raw.push(raw);
    } else if (cur && /^[ \t]/.test(line)) {
      cur.text.push(line.slice(1));
      cur.raw.push(raw);
    } else {
      lines.push({ raw: [raw], text: [line] });
      quoted = /QUOTED-PRINTABLE/i.test(line.slice(0, Math.max(headEnd(line), 0)));
    }
  }
  return lines.map((l) => ({ raw: l.raw.join(''), text: l.text.join('') }));
}

// ── property parsing ───────────────────────────────────────
// v2.1 may leave the name of a parameter out, e.g. TEL;HOME;VOICE.
function parseParam(seg: string): { key: string; values: string[] } {
  const eq = seg.indexOf('=');
  const bare = /^(QUOTED-PRINTABLE|BASE64|[78]BIT)$/i.test(seg) ? 'ENCODING' : 'TYPE';
  return {
    key: eq === -1 ? bare : seg.slice(0, eq).toUpperCase(),
    values: seg.slice(eq + 1).split(',').map((v) => v.replace(/^"|"$/g, '')),
  };
}
function parseParams(segments: string[]): Record<string, string[]> {
  const params: Record<string, string[]> = {};
  for (const seg of segments) {
    if (!seg) continue;
    const { key, values } = parseParam(seg);
    (params[key] ??= []).push(...values);
  }
  return params;
}

// The head at its semicolons: the name of the line, then its parameters. A quoted
// one may hold a semicolon; a quote that never closes is just a character.
function splitHead(head: string): string[] {
  const out: string[] = [];
  let quoted = false;
  for (const part of head.split(';')) {
    if (quoted) out[out.length - 1] += `;${part}`;
    else out.push(part);
    if (part.split('"').length % 2 === 0) quoted = !quoted;
  }
  return quoted ? head.split(';') : out;
}

// The colon that ends the head: the first one that is not inside a quoted parameter.
function headEnd(line: string): number {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ':' && !quoted) return i;
  }
  return line.indexOf(':');
}

function parseLine({ raw, text }: Line): VProp {
  const colon = headEnd(text);
  // Not a property: shown nowhere, but still a line of the file.
  if (colon === -1) return { name: '', group: null, params: {}, head: '', value: '', raw };
  const head = text.slice(0, colon);
  const segments = splitHead(head);
  let nameSeg = segments[0];
  let group: string | null = null;
  const dot = nameSeg.indexOf('.');
  if (dot !== -1) {
    group = nameSeg.slice(0, dot);
    nameSeg = nameSeg.slice(dot + 1);
  }
  return {
    name: nameSeg.toUpperCase(),
    group,
    params: parseParams(segments.slice(1)),
    head,
    value: text.slice(colon + 1),
    raw,
  };
}

// ── type labels ────────────────────────────────────────────
// The words that name a type, strongest first, with the label each one gets,
// and the words to skip: they say something else about the line.
interface TypeWords { labels: Record<string, string>; skip: string[] }
const PHONE_WORDS: TypeWords = {
  labels: { CELL: 'mobile', MOBILE: 'mobile', IPHONE: 'mobile', WORK: 'work', HOME: 'home', FAX: 'fax', MAIN: 'main' },
  skip: ['VOICE', 'PREF', 'INTERNET', 'CANONICAL'],
};
const EMAIL_WORDS: TypeWords = { labels: { HOME: 'home', WORK: 'work' }, skip: ['INTERNET', 'PREF'] };

// The word that decides the label of a line, spelled as the line spells it.
function typeWord(types: string[], words: TypeWords): string | undefined {
  for (const known of Object.keys(words.labels)) {
    const hit = types.find((t) => t.toUpperCase() === known);
    if (hit) return hit;
  }
  return types.find((t) => t && !words.skip.includes(t.toUpperCase()));
}
function typeLabel(types: string[], words: TypeWords): string {
  const word = typeWord(types, words);
  return word ? words.labels[word.toUpperCase()] ?? word.toLowerCase() : 'other';
}
function typeToParam(type: string): string | null {
  const map: Record<string, string> = { mobile: 'CELL', home: 'HOME', work: 'WORK', fax: 'FAX', main: 'MAIN' };
  if (map[type]) return map[type];
  if (!type || type === 'other') return null;
  return type.toUpperCase();
}

function photoDataUrl(prop: VProp): string {
  if (prop.value.startsWith('data:')) return prop.value;
  const t = (prop.params.TYPE?.[0] ?? 'JPEG').toUpperCase();
  const mime = t.includes('PNG') ? 'image/png' : t.includes('GIF') ? 'image/gif' : t.includes('WEBP') ? 'image/webp' : 'image/jpeg';
  return `data:${mime};base64,${prop.value}`;
}

function formatAddress(p: VProp): string {
  const [po, ext, street, city, region, postal, country] = splitStructured(p);
  const streetLine = [po, ext, street].filter(Boolean).join(' ');
  const cityLine = [city, [region, postal].filter(Boolean).join(' ').trim()].filter(Boolean).join(', ');
  return [streetLine, cityLine, country].filter(Boolean).join(', ');
}

// ── build the display view from raw props ──────────────────
function fromProps(props: VProp[], lead: string, tail: string): ParsedVCard {
  const first = (name: string) => props.find((p) => p.name === name);
  const all = (name: string) => props.filter((p) => p.name === name);
  const text = (name: string) => { const p = first(name); return p ? textOf(p) : null; };
  const rows = (name: string, words: TypeWords) => props.flatMap((p, line) =>
    (p.name === name ? [{ type: typeLabel(p.params.TYPE ?? [], words), value: textOf(p), line }] : []));

  let fullName = text('FN') ?? '';
  if (!fullName && first('N')) {
    const [family, given] = splitStructured(first('N')!);
    fullName = [given, family].filter(Boolean).join(' ').trim();
  }
  const orgProp = first('ORG');
  const org = orgProp ? (splitStructured(orgProp).find(Boolean) ?? null) : null;
  const photoProp = first('PHOTO');

  return {
    fullName,
    org,
    title: text('TITLE'),
    phones: rows('TEL', PHONE_WORDS),
    emails: rows('EMAIL', EMAIL_WORDS),
    addresses: all('ADR').map((p) => ({ type: typeLabel(p.params.TYPE ?? [], PHONE_WORDS), value: formatAddress(p) })),
    urls: all('URL').map((p) => textOf(p)),
    birthday: text('BDAY'),
    note: text('NOTE'),
    photo: photoProp ? { dataUrl: photoDataUrl(photoProp) } : null,
    props,
    lead,
    tail,
  };
}

// ── public API ─────────────────────────────────────────────
export function parseVCards(text: string): ParsedVCard[] {
  const cards: ParsedVCard[] = [];
  let lead = '';
  let cur: VProp[] | null = null;
  const close = (tail: string) => {
    cards.push(fromProps(cur ?? [], lead, tail));
    lead = '';
    cur = null;
  };
  // Tolerate a missing END: it is still a contact, unless there is nothing in it.
  const closeUnended = () => {
    if (cur?.some((p) => p.name)) close('');
    else lead += cur?.map((p) => p.raw).join('') ?? '';
    cur = null;
  };
  for (const line of splitLines(text)) {
    const upper = line.text.trim().toUpperCase();
    if (upper === 'BEGIN:VCARD') {
      closeUnended();
      lead += line.raw;
      cur = [];
    } else if (cur === null) {
      if (cards.length) cards[cards.length - 1].tail += line.raw;
      else lead += line.raw;
    } else if (upper === 'END:VCARD') close(line.raw);
    else cur.push(parseLine(line));
  }
  closeUnended();
  if (cards.length) cards[cards.length - 1].tail += lead;
  return cards;
}

export function serializeVCards(cards: ParsedVCard[]): string {
  return cards.map((card) => card.lead + card.props.map((p) => p.raw).join('') + card.tail).join('');
}

// ── writing a line ─────────────────────────────────────────
function foldLine(line: string, eol: string): string {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = '';
  let curBytes = 0;
  let isCont = false;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    const max = 75 - (isCont ? 1 : 0);
    if (curBytes + b > max && cur !== '') {
      out.push((isCont ? ' ' : '') + cur);
      isCont = true;
      cur = ch;
      curBytes = b;
    } else {
      cur += ch;
      curBytes += b;
    }
  }
  out.push((isCont ? ' ' : '') + cur);
  return out.join(eol);
}

// Quoted-printable has its own way to go on in the next line: a "=" at the end.
function quotedPrintableLine(head: string, text: string, eol: string): string {
  let out = '';
  let line = `${head}:`;
  for (const byte of new TextEncoder().encode(text)) {
    const ch = String.fromCharCode(byte);
    const token = /[A-Za-z0-9@._+-]/.test(ch) ? ch : `=${byte.toString(16).toUpperCase().padStart(2, '0')}`;
    if (line.length + token.length > 75) { out += `${line}=${eol}`; line = ''; }
    line += token;
  }
  return out + line;
}

// The head with each parameter passed through `fn`; null takes one out.
function editHead(head: string, fn: (key: string, seg: string) => string | null): string {
  const [name, ...params] = splitHead(head);
  return [name, ...params.map((seg) => (seg ? fn(parseParam(seg).key, seg) : seg)).filter((seg) => seg !== null)].join(';');
}

// The head with another type. Only the word that names the type is swapped;
// PREF, VOICE and every other parameter stay as they are.
function retype(head: string, type: string, words: TypeWords): string {
  const to = typeToParam(type);
  for (;;) {
    const types = parseParams(splitHead(head).slice(1)).TYPE ?? [];
    const from = typeWord(types, words);
    if (!from) return to ? `${head};TYPE=${to}` : head;
    if (typeLabel(types, words) === type) return head;
    const lower = from === from.toLowerCase();
    const put = to && !types.some((t) => t.toUpperCase() === to) ? [lower ? to.toLowerCase() : to] : [];
    head = editHead(head, (key, seg) => {
      const { values } = parseParam(seg);
      if (key !== 'TYPE' || !values.includes(from)) return seg;
      const list = values.flatMap((v) => (v === from ? put : [v])).join(',');
      return list ? seg.slice(0, seg.indexOf('=') + 1) + (seg.includes('"') ? `"${list}"` : list) : null;
    });
  }
}

// A line with this head that says `text`, written the way its head and version ask for.
function writeLine(head: string, text: string, v21: boolean, eol: string): VProp {
  const params = parseParams(splitHead(head).slice(1));
  const charset = params.CHARSET?.[0]?.toUpperCase();
  let quoted = isQuotedPrintable(params);
  // We write UTF-8. v2.1 takes a line for ASCII unless the line itself says otherwise.
  if (/[\u0080-\uFFFF]/.test(text) && charset !== 'UTF-8' && (v21 || charset)) {
    head = `${editHead(head, (key, seg) => (key === 'CHARSET' || (key === 'ENCODING' && !quoted) ? null : seg))};CHARSET=UTF-8`;
    if (v21 && !quoted) { head += ';ENCODING=QUOTED-PRINTABLE'; quoted = true; }
  }
  // v4 may keep a number as a link (tel:+1...). Plain text in its place is no link.
  let link = !!params.VALUE?.some((v) => v.toUpperCase() === 'URI');
  if (link && !/^[a-z][a-z\d+.-]*:/i.test(text)) {
    head = editHead(head, (key, seg) => (key === 'VALUE' ? null : seg));
    link = false;
  }
  const value = link ? text.replace(/\s/g, '') : escapeText(text, v21);
  const raw = quoted ? quotedPrintableLine(head, text, eol)
    // v2.1 may only break a line at a space, so a long one stays long.
    : v21 ? `${head}:${value}`
      : foldLine(`${head}:${value}`, eol);
  return parseLine(splitLines(raw + eol)[0]);
}

// ── editing (basics: name, phones, emails) ─────────────────
// Takes the whole form and rewrites only the lines whose text or type is no
// longer what the card says.
export function applyEdits(
  card: ParsedVCard,
  edits: { fullName?: string; phones?: VPhone[]; emails?: VEmail[] },
): ParsedVCard {
  const v21 = card.props.some((p) => p.name === 'VERSION' && p.value.trim() === '2.1');
  const lineEnd = (raw: string) => /(?:\r?\r?\n|\r)$/.exec(raw)?.[0] ?? '';
  // A line is written with the line end of the one it replaces, or of the one above it.
  const write = (i: number, head: string, text: string) =>
    writeLine(head, text, v21, lineEnd(card.props[i]?.raw ?? '') || lineEnd(card.lead) || CRLF);
  // out[i + 1] is what stands in place of line i, with new lines below it; out[0] goes above them all.
  const out: VProp[][] = [[], ...card.props.map((p) => [p])];
  const put = (i: number, ...lines: VProp[]) => {
    out[i + 1] = out[i + 1].flatMap((p) => (p === card.props[i] ? lines : [p]));
  };
  const lastOf = (name: string) => card.props.map((p) => p.name).lastIndexOf(name);

  const fullName = edits.fullName?.trim();
  if (fullName !== undefined && fullName !== card.fullName.trim()) {
    const at = card.props.findIndex((p) => p.name === 'FN');
    // A new one goes below N and VERSION: v4 wants VERSION to come first.
    const above = Math.max(lastOf('N'), lastOf('VERSION'));
    if (at !== -1) put(at, write(at, card.props[at].head, fullName));
    else if (fullName) out[above + 1].push(write(above, 'FN', fullName));
  }

  const removedGroups: string[] = [];
  const editRows = (name: 'TEL' | 'EMAIL', words: TypeWords, rows: VPhone[]) => {
    card.props.forEach((p, i) => {
      if (p.name !== name) return;
      const was = textOf(p).trim();
      const row = rows.find((r) => r.line === i);
      const value = row?.value.trim() ?? '';
      if (!row || (was && !value)) {
        put(i);
        if (p.group) removedGroups.push(p.group.toLowerCase());
        return;
      }
      const head = row.type === typeLabel(p.params.TYPE ?? [], words) ? p.head : retype(p.head, row.type, words);
      if (value !== was || (head !== p.head && !p.raw.startsWith(p.head))) put(i, write(i, head, value));
      else if (head !== p.head) put(i, parseLine(splitLines(head + p.raw.slice(p.head.length))[0]));
    });
    const added = rows.filter((r) => card.props[r.line ?? -1]?.name !== name && r.value.trim());
    const above = lastOf(name) === -1 ? card.props.length - 1 : lastOf(name);
    out[above + 1].push(...added.map((r) => write(above, retype(name, r.type, words), r.value.trim())));
  };
  if (edits.phones !== undefined) editRows('TEL', PHONE_WORDS, edits.phones);
  if (edits.emails !== undefined) editRows('EMAIL', EMAIL_WORDS, edits.emails);

  // Apple keeps the name of a row in a line of its own (item1.X-ABLabel); it goes with the row.
  const left = out.flat();
  card.props.forEach((p, i) => {
    const group = p.group?.toLowerCase() ?? '';
    if (p.name !== 'X-ABLABEL' || !removedGroups.includes(group)) return;
    if (!left.some((q) => q.name !== 'X-ABLABEL' && q.group?.toLowerCase() === group)) put(i);
  });

  // What was cut off has to end before a new line can follow it: the last line of
  // a file with a line end, a quoted-printable one that breaks off with an empty line.
  const own = new Set(card.props);
  const props = out.flat().map((p, i, all) => {
    if (i === all.length - 1 || own.has(all[i + 1])) return p;
    const end = lineEnd(p.raw) || lineEnd(card.lead) || CRLF;
    const text = p.raw.slice(0, p.raw.length - lineEnd(p.raw).length);
    return { ...p, raw: text + (isQuotedPrintable(p.params) && text.endsWith('=') ? end + end : end) };
  });
  return fromProps(props, card.lead, card.tail);
}
