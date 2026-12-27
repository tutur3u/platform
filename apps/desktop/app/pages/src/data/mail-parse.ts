import { cleanName } from '../chat-files/types';
import { LumenError } from '../errors';
import type { TextResult } from './document-parse';
import { MAIL, MAIL_NOTES, type MailNote, MAY_BE_HIDDEN } from './mail-notes';
import { asBrowsers, bareWords, openEnd } from './mail-page';
import { sheetsOf } from './mail-styles';
import { details, heading, letters, marked, type Noticed, oneLine, pageWords, quoted, type Seen, spoken, tidy, whispers } from './mail-text';
import { RAW_MAX_TEXT } from './raw-types';

/** What one email may hold. What is over a limit is said on top of its text. */
const MOST = { depth: 12, parts: 1_000, names: 40, line: 20_000, shown: 1_000, address: 320, addresses: 5, page: 2 * 1024 * 1024, before: 300 } as const;
const CUT = ' [...]';
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const ONCE = ['From', 'To', 'Cc', 'Bcc', 'Reply-To', 'Date', 'Subject'] as const;

/** `page`: the text comes from a web page, which is what mail programs show. */
export interface Part { text: string; page?: boolean }
type Head = Map<string, string>;
type Note = (what: MailNote) => void;
type Root = Parameters<typeof pageWords>[0];
/** With `documentElement`, what <html> says about the look of the words counts too. */
export type OpenPage = (html: string) => Promise<{ body: Root; documentElement?: Root | null }>;

const short = (text: string, most: number = MOST.line) => text.length > most ? text.slice(0, most) + CUT : text;

/** A line on top of an email. */
export type Row = [label: string, value?: string];
export const shown = (text: string) => short(text, MOST.shown);
/** Who wrote or gets an email. A long name is cut, so that it cannot push away the addresses, whose ends say whose they are. */
export function person(name: string, ...addresses: string[]) {
  const mails = addresses.filter(Boolean).map((address) => address.length > MOST.address ? `${address.slice(0, 60)}${CUT}${address.slice(60 - MOST.address)}` : address);
  if (!mails.length) return shown(name);
  if (!name) return mails.join(', ');
  const behind = mails.map((mail) => `<${mail}>`).join(', ');
  const room = Math.max(MOST.shown - behind.length, 200);
  return `${name.length > room ? name.slice(0, room) + CUT : name} ${behind}`;
}

/** The addresses that an email goes to or comes from: those that stand neither in quotes nor in a remark. Of many, the first ones and the last. */
function addressesIn(raw: string) {
  let [remarks, quotes, start] = [0, false, 0];
  const outside: string[] = [];
  for (let at = 0; at < raw.length; at += 1) {
    const sign = raw[at]!;
    if (sign === '\\' && (quotes || remarks)) { at += 1; continue; }
    const covered = quotes || remarks > 0;
    if (sign === '"' && !remarks) quotes = !quotes;
    else if (sign === '(' && !quotes) remarks += 1;
    else if (sign === ')' && !quotes && remarks) remarks -= 1;
    else continue;
    if (!covered && (quotes || remarks)) outside.push(raw.slice(start, at));
    if (covered && !quotes && !remarks) start = at + 1;
  }
  const found = (text: string) => text.split(/[\s,;<>()"]+/).filter((word) => word.includes('@'));
  if (!quotes && !remarks) outside.push(raw.slice(start));
  const clear = found(outside.join(' '));
  // Quotes or remarks that never end hide nothing.
  const all = clear.length && !quotes && !remarks ? clear : found(raw);
  const named = all.length ? all : raw.includes('<') ? [raw.slice(raw.lastIndexOf('<') + 1).split('>', 1)[0]!.slice(-MOST.address)] : [];
  return [...new Set(named.length > MOST.addresses ? [...named.slice(0, MOST.addresses - 1), named.at(-1)!] : named)].map((one) => oneLine(letters(Buffer.from(one, 'latin1'))));
}

/** Lines with addresses are kept whole until the address was found. */
const PEOPLE = new Set(['from', 'to', 'cc', 'bcc', 'reply-to']);
const NAMED = /^([!-9;-~]{1,100})[ \t]{0,20}:[ \t]?(.*)$/;
/** What programs write above an email or a part, so more of these below an odd line show that the lines about it go on. */
const KNOWN = /^(?:content-[a-z-]{1,40}|mime-version|received|return-path|message-id|date|from|to|cc|bcc|subject|reply-to|sender|references|in-reply-to|delivered-to|user-agent|(?:x|arc|list|dkim|authentication|resent|thread|auto)-[!-9;-~]{1,90})[ \t]{0,20}:/i;

/** Where the last known line about an email starts, before the first empty line. */
function lastKnown(raw: string, from: number) {
  let last = -1;
  for (let at = from; at < raw.length;) {
    const end = raw.indexOf('\n', at);
    const line = raw.slice(at, Math.min(end < 0 ? raw.length : end, at + 200)).replace(/\r$/, '');
    if (!line) break;
    if (KNOWN.test(line)) last = at;
    if (end < 0) break;
    at = end + 1;
  }
  return last;
}

/** The lines about an email or a part, and where its text starts. Every byte stands for one letter until its character set is known. `odd`: a line among them is none. */
function open(raw: string, inside = false): { head: Head; body: string; odd?: boolean } {
  const head: Head = new Map();
  let last = '';
  let at = 0;
  let odd = false;
  let known: number | undefined;
  while (at < raw.length) {
    const end = raw.indexOf('\n', at);
    const line = raw.slice(at, end < 0 ? raw.length : end).replace(/\r$/, '');
    const next = end < 0 ? raw.length : end + 1;
    if (!line) return { head, body: raw.slice(next), odd };
    const [, name, value] = NAMED.exec(line) ?? [];
    if (/^[ \t]/.test(line) && last) {
      const had = head.get(last)!;
      if (PEOPLE.has(last)) head.set(last, `${had} ${line.trim()}`);
      else if (!had.endsWith(CUT)) head.set(last, had.length < MOST.line ? `${had} ${short(line.trim())}` : had + CUT);
    } else if (name) {
      last = name.toLowerCase();
      // Who wrote a line twice wants the second one to be overlooked. Mail programs show the first.
      if (head.has(last)) { if (last.startsWith('content-') && head.get(last)!.trim() !== value!.trim()) odd = true; last = `${last} `; }
      head.set(last, PEOPLE.has(last) ? value! : short(value!));
    }
    // Some programs put such a line before an email.
    else if (!/^>?From /.test(line)) {
      if (head.size || inside) known ??= lastKnown(raw, next);
      // Anything else belongs to the text, unless lines about the email still follow. Those must never be read as its words.
      if (known === undefined || at > known) return { head, body: raw.slice(at), odd };
      [odd, last] = [true, ''];
    }
    at = next;
  }
  return { head, body: '', odd };
}

/** The parts between the lines that an email names for it. The last one may be missing when it was cut off: then nothing is `behind`. */
function split(body: string, boundary = ''): { parts: string[]; before: string; behind?: string } {
  const parts: string[] = [];
  if (!boundary) return { parts, before: '' };
  const mark = `--${boundary}`;
  let start = -1;
  let before = '';
  for (let at = body.indexOf(mark); at >= 0; at = body.indexOf(mark, at + mark.length)) {
    if (at > 0 && body[at - 1] !== '\n') continue;
    const end = body.indexOf('\n', at);
    const rest = body.slice(at + mark.length, end < 0 ? body.length : Math.min(end, at + mark.length + 200)).trim();
    // Another mark can start with the same letters.
    if (rest && rest !== '--') continue;
    if (start >= 0) parts.push(body.slice(start, at).replace(/\r?\n$/, ''));
    else before = body.slice(0, at);
    start = end < 0 ? body.length : end + 1;
    if (rest) return { parts, before, behind: body.slice(start) };
    // One more than are read, so that whoever counts them finds out.
    if (parts.length > MOST.parts) return { parts, before, behind: '' };
  }
  if (start >= 0) parts.push(body.slice(start));
  return { parts, before };
}

const isText = (bytes: Buffer) => { try { return !/[\0-\x08\x0e-\x1f]/.test(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { return false; } };
/** The bytes of a part that was written as base64, up to its end. A mailing list can put a line in plain letters behind it. */
function plainBytes(body: string): { bytes: Buffer; behind: boolean } {
  let at = 0;
  let begun = false;
  while (at < body.length) {
    const end = body.indexOf('\n', at);
    const line = body.slice(at, end < 0 ? body.length : end).trim();
    const over = begun && !line;
    if (over || !/^[A-Za-z0-9+/]*={0,2}$/.test(line)) break;
    at = end < 0 ? body.length : end + 1;
    begun ||= Boolean(line);
    if (line.endsWith('=')) break;
  }
  const [code, rest] = [body.slice(0, at).trim(), body.slice(at)];
  const bytes = Buffer.from(code, 'base64');
  if (!rest.trim()) return { bytes, behind: false };
  // Mail programs pass over a sign that does not belong there, or an empty line, and go on. Words in plain letters are no code.
  if (!/\S[ \t]+\S/.test(rest)) {
    const more = rest.replace(/[^A-Za-z0-9+/=]+/g, '');
    const ended = code.endsWith('=');
    const all = ended ? more : code.replace(/\s+/g, '') + more;
    if (more && all.length % 4 === 0 && /^[^=]+={0,2}$/.test(all)) {
      const whole = Buffer.from(all, 'base64');
      if (isText(whole)) return { bytes: ended ? Buffer.concat([bytes, whole]) : whole, behind: false };
    }
  }
  return { bytes, behind: true };
}

/** Files that old programs wrote into the text, from a line with `begin` to one with `end`. Their names, and the text without them. */
function withoutCode(text: string): { text: string; files: string[] } {
  if (!/^begin [0-7]{3,4} /m.test(text)) return { text, files: [] };
  const [files, kept]: [string[], string[]] = [[], []];
  // The first sign of a line of code says how much it holds.
  const isCode = (line = '') => /^[!-`][ -`]{1,61}$/.test(line) && Math.abs(line.length - 1 - Math.ceil((line.charCodeAt(0) - 32) / 3) * 4) <= 3;
  const lines = text.split(/\r?\n/);
  for (let at = 0; at < lines.length; at += 1) {
    const name = /^begin [0-7]{3,4} (\S.{0,250})$/.exec(lines[at]!)?.[1];
    if (!name || !isCode(lines[at + 1])) { kept.push(lines[at]!); continue; }
    files.push(name);
    while (isCode(lines[at + 1])) at += 1;
    if (/^[ `]?$/.test(lines[at + 1] ?? '')) at += 1;
    if (lines[at + 1]?.trim() === 'end') at += 1;
  }
  return { text: kept.join('\n'), files };
}

/** The day and time as the sender's clock showed it, with its distance from UTC. What is no real day stays as it was sent. */
function moment(value: string) {
  const [, day, month, year, hour, minute, second = '0', zone = '', rest] = /(\d{1,2})\s+([a-z]{3})[a-z]*\.?\s+(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([+-]\d{2}:?\d{2}|\(?(?:UTC|GMT)[+-]\d{1,2}(?::?\d{2})?\)?|[a-z]{1,5}\b))?(.*)$/i.exec(value) ?? [];
  const at = MONTHS.indexOf(month?.toLowerCase() ?? '');
  if (at < 0 || !/^\s*(?:\([^()]*\)\s*)?$/.test(rest!)) return value;
  const date = new Date(Date.UTC(Number(year), at, Number(day)));
  const [, hours, minutes] = /^[+-](\d{2}):?(\d{2})$/.exec(zone) ?? [];
  if (date.getUTCMonth() !== at || date.getUTCDate() !== Number(day) || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 60 || Number(hours ?? 0) > 14 || Number(minutes ?? 0) > 59) return value;
  return `${year}-${String(at + 1).padStart(2, '0')}-${day!.padStart(2, '0')} ${hour!.padStart(2, '0')}:${minute}${zone ? ` ${hours ? zone.replace(':', '') : zone.replace(/[()]/g, '')}` : ''}`;
}

const row = ([label, value]: Row) => value ? [`${label}: ${value}`] : [];
/** A name with a comma could pass for two files, and one with a remark in it for a file that was read. */
const listed = (name: string) => `${/[,"]|\(not read/i.test(name) ? `"${name.replaceAll('"', "'")}"` : name} (not read)`;
/** What stands for an attachment without a name: its kind, so that nobody misses it. */
export const unnamed = (kind: string) => kind === MAIL ? 'email.eml' : kind === 'text/calendar' ? 'invitation.ics' : /^[\w.+-]{1,60}\/[\w.+-]{1,80}$/.test(kind) ? kind : 'application/octet-stream';

/** The text of an email that has two versions of it. The one that people see counts, and a difference is said. */
export function chosen(texts: Part[], links: Set<string>, note: Note) {
  const best = texts.findLast(({ text, page }) => page && text) ?? texts.findLast(({ text }) => text);
  if (!best) return '';
  const marked = best.text.includes(MAY_BE_HIDDEN);
  const words = spoken(best.text.replaceAll(MAY_BE_HIDDEN, ' '), links);
  // The plainest comes first, and says the same in fewer signs.
  // Only the page knows which of its words may be hidden.
  if (texts.every((one) => one === best || spoken(one.text, links) === words)) return marked ? best.text : texts[0]!.text;
  note('differs');
  return best.text;
}

/** The words of an email that is written as a page. None that a person may see is lost without a note. */
export async function pageText(html: string, openPage: OpenPage, seen: Seen, note: Note) {
  const all = asBrowsers(html);
  const page = all.slice(0, MOST.page);
  if (all.length > MOST.page) note('page');
  // Some letters get longer in lower case, and then every place behind them would be another one.
  const lower = page.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
  const styles: string[] = [];
  for (let at = lower.indexOf('<style'); at >= 0; at = lower.indexOf('<style', at)) {
    const [start, end] = [lower.indexOf('>', at) + 1, lower.indexOf('</style', at)];
    if (!start || end < start) break;
    styles.push(page.slice(start, end));
    at = end;
  }
  if (whispers(page)) seen.hidden = true;
  const sheets = sheetsOf(styles.join('\n'));
  /** The words of a part, when the parser came to its end. */
  const read = async (part: string, look = sheets) => {
    const [end, found]: [string, Seen] = [crypto.randomUUID(), { links: new Set(), pictures: 0 }];
    const { body, documentElement } = await openPage(`${part}<i id="${end}"></i>`);
    const words = pageWords(documentElement ?? body, found, look, end);
    if (!found.ended) return undefined;
    for (const link of found.links) seen.links.add(link);
    seen.pictures += found.pictures;
    for (const what of ['hidden', 'unsure', 'leads'] as const) seen[what] ||= found[what];
    return words;
  };
  let { at, odd } = openEnd(page);
  let words = await read(page.slice(0, at));
  // What only the limit cut off is no fault of the page.
  const whole = at === page.length || (all.length > MOST.page && openEnd(all.slice(at)).at > 0);
  if (words === undefined || !whole) {
    // Something never ends and takes all words behind it along. A browser may show them or not, so they stay and are marked, whatever the page says about its look.
    if (words === undefined) at = 0;
    words = `${words ?? ''}\n${await read(`<div style="color:#fff;background:#fff">${bareWords(page.slice(at))}</div>`, sheetsOf('')) ?? ''}`;
    odd = true;
  }
  if (odd) note('built');
  for (const what of ['hidden', 'unsure', 'leads'] as const) if (seen[what]) note(what);
  return marked(tidy(words ?? ''));
}

/** An email as Lumen writes it down. `files` are what is attached, which is only named. */
export function written(from: string, rows: Row[], files: string[], text: string, notes: Set<MailNote>): TextResult {
  if (files.length > MOST.names) notes.add('names');
  const about = [...rows, ['Attachments', files.slice(0, MOST.names).map(listed).join(', ')] as Row].flatMap(row);
  const room = RAW_MAX_TEXT - about.join('\n').length - MOST.line;
  if (text.length > room) notes.add('long');
  // The first block is Lumen's and always starts with who sent it, so no text can pass for it. What is missing comes right
  // after, because a record keeps only the beginning of a long text.
  const top = [`From: ${from || '(not given)'}`, ...row(['Note', [...notes].map((what) => MAIL_NOTES[what]).join(' ')]), ...about];
  return { text: [top.join('\n'), text.slice(0, room)].filter(Boolean).join('\n\n') };
}

/**
 * Reads one email: who wrote to whom, when and about what, then its words. Attachments are named and never opened, nothing it
 * names is loaded, and of the lines about it only those in `ONCE` are kept. What else is missing is said on top.
 */
export async function parseMail(bytes: Buffer, openPage: OpenPage): Promise<TextResult> {
  const { head, body, odd } = open(bytes.toString('latin1').replace(/^\xef\xbb\xbf/, '').replace(/^(?:\r?\n){1,20}/, ''));
  if (!['from', 'to', 'subject', 'date', 'received', 'message-id'].some((name) => head.has(name))) throw new LumenError('data_file_invalid');
  const notes = new Set<MailNote>();
  const note: Note = (what) => { notes.add(what); };
  const noticed: Noticed = { doubt: () => note('letters'), hidden: () => note('hidden') };
  const files: string[] = [];
  const seen: Seen = { links: new Set(), pictures: 0 };
  let left: number = MOST.parts;

  /** `usual`: what a part is that does not say it. */
  async function part({ head, body, odd }: ReturnType<typeof open>, depth: number, usual = 'text/plain'): Promise<Part> {
    left -= 1;
    if (odd) note('built');
    if (depth > MOST.depth || left < 0) { note('parts'); return { text: '' }; }
    // Of two lines the one with parts counts. Read as plain words, those would stand here as they were sent.
    const type = details([head.get('content-type'), head.get('content-type ')].find((line) => /^\s*multipart\//i.test(line ?? '')) ?? head.get('content-type'));
    const kind = type.is.includes('/') ? type.is : usual;
    if (kind.startsWith('multipart/')) {
      const { parts, before, behind } = split(body, type.exact('boundary')?.trimEnd());
      if (!parts.length) { if (body.trim()) note('marks'); return { text: '' }; }
      // Nearly every program writes a sentence before the first part.
      if (before.trim().length > MOST.before || behind?.trim()) note('outside');
      if (behind === undefined) note('ends');
      const found: Part[] = [];
      for (const inside of parts) {
        found.push(await part(open(inside, true), depth + 1, kind === 'multipart/digest' ? MAIL : undefined));
        if (left < 0) break;
      }
      const texts = found.filter(({ text, page }) => text || page);
      return { text: kind === 'multipart/alternative' ? chosen(texts, seen.links, note) : texts.map(({ text }) => text).filter(Boolean).join('\n\n'), page: texts.some(({ page }) => page) };
    }
    const placed = details(head.get('content-disposition'));
    const called = oneLine(placed.get('filename') || type.get('name') || '');
    const name = called && cleanName(called);
    const attached = placed.is === 'attachment';
    // A picture that stands in the page, such as the sign of a company.
    if (kind.startsWith('image/') && !attached && head.has('content-id')) { seen.pictures += 1; return { text: '' }; }
    if (name || attached || (kind !== 'text/plain' && kind !== 'text/html')) { files.push(name || unnamed(kind)); return { text: '' }; }
    const coding = (head.get('content-transfer-encoding') ?? '').replace(/\([^()]*\)/g, '').trim().split(/[\s;]/, 1)[0]!.toLowerCase();
    if (!/^(?:base64|quoted-printable|[78]-?bits?|binary|)$/.test(coding)) { note('coded'); return { text: '' }; }
    const decoded = coding === 'base64' ? plainBytes(body) : { bytes: coding === 'quoted-printable' ? quoted(body) : Buffer.from(body, 'latin1'), behind: false };
    if (decoded.behind) note('outside');
    const text = letters(decoded.bytes, type.get('charset'), noticed.doubt);
    // One such sign can slip into a text. Many of them are no text.
    if ((text.match(/[\0-\x08\x0e-\x1a\x1c-\x1f]/g)?.length ?? 0) > 3 + text.length / 100) { note('coded'); return { text: '' }; }
    if (kind === 'text/html') return { text: await pageText(text, openPage, seen, note), page: true };
    if (whispers(text)) note('hidden');
    const plain = withoutCode(text);
    files.push(...plain.files.map((file) => cleanName(oneLine(file))));
    return { text: tidy(plain.text) };
  }

  const { text } = await part({ head, body, odd }, 0);
  if (ONCE.some((label) => head.has(`${label.toLowerCase()} `))) note('twice');
  if (seen.pictures) note('pictures');
  const raw = (label: string) => head.get(label.toLowerCase()) ?? '';
  const line = (label: string) => shown(heading(raw(label), noticed));
  const who = (label: string) => {
    const text = heading(raw(label).slice(0, MOST.line), noticed);
    if (text.length <= MOST.shown && raw(label).length <= MOST.line) return text;
    // Those that stand in front anyway need not come twice.
    const all = addressesIn(raw(label));
    const front = text.slice(0, 200);
    return person(text, ...all.filter((address, at) => at === all.length - 1 || !front.includes(address)));
  };
  const [from, answer] = [who('From'), who('Reply-To')];
  return written(from, [['To', who('To')], ['Cc', who('Cc')], ['Bcc', who('Bcc')], ['Reply-To', answer === from ? '' : answer], ['Date', moment(line('Date'))], ['Subject', line('Subject')]], files, text, notes);
}
