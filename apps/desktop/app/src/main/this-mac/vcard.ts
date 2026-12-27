import { readFileSync, statSync } from 'node:fs';
import { escaped, folded } from './export.ts';
import {
  birthday as asBirthday,
  cleanText,
  type ContactFields,
  contactFields,
  isId,
  LONGEST,
  MOST_LINES,
  NotAllowed,
} from './fields.ts';
import {
  BadFile,
  copyId,
  entriesIn,
  type Incoming,
  nothing,
} from './import.ts';
import { type Contact, MOST } from './store.ts';

/** With a picture in each contact, such files grow fast. */
const LARGEST_FILE = 100_000_000;
/** Far more than any program writes. A file made to use up memory has more. */
const MOST_IN_ONE = 10_000;
const MOST_SETTINGS = 100;
const MOST_PARTS = 20;

// Other programs write these files, in three versions of the format and with
// mistakes. What can't be read is refused or counted, never guessed.

/** The same name for all years, as Apple writes a birthday without one. */
const NO_YEAR = '1604';

/** Contacts for address books, in the version that most of them read. */
export function contactsText(contacts: Contact[]): string {
  const lines = contacts.flatMap((contact) => {
    const { id, name, company, phones, emails, birthday, address, note } =
      contact;
    const shown = [name, company, phones, emails]
      .map((text) => text.trim().split('\n', 1)[0])
      .find(Boolean);
    const all = (text: string) => text.split('\n').filter(Boolean);
    return [
      'BEGIN:VCARD',
      'VERSION:3.0',
      `UID:${id}`,
      `FN:${escaped(shown ?? '')}`,
      // Nobody can tell which part of a name is the family's.
      `N:;${escaped(name)};;;`,
      ...(company ? [`ORG:${escaped(company)}`] : []),
      ...all(phones).map((phone) => `TEL:${escaped(phone)}`),
      ...all(emails).map((email) => `EMAIL:${escaped(email)}`),
      ...(birthday === null
        ? []
        : birthday.startsWith('--')
          ? [
              `BDAY;X-APPLE-OMIT-YEAR=${NO_YEAR}:${NO_YEAR}-${birthday.slice(2)}`,
            ]
          : [`BDAY:${birthday}`]),
      ...(address ? [`ADR:;;${escaped(address)};;;;`] : []),
      ...(note ? [`NOTE:${escaped(note)}`] : []),
      'END:VCARD',
    ];
  });
  return `${lines.map(folded).join('\r\n')}\r\n`;
}

type Line = { name: string; settings: string[]; value: string };
/** Counted as something that found no place. */
const UNKNOWN: Line = { name: 'UNKNOWN', settings: [], value: '?' };

/** Splits at a mark, but not where `skips` says that it is only text. */
function split(
  text: string,
  mark: string,
  skips: '"' | '\\',
  most = Number.POSITIVE_INFINITY
): string[] {
  const parts: string[] = [];
  let from = 0;
  let isQuoted = false;
  for (let at = 0; at < text.length && parts.length < most - 1; at++) {
    const character = text[at];
    if (skips === '\\' && character === '\\') at++;
    else if (skips === '"' && character === '"') isQuoted = !isQuoted;
    else if (character === mark && !isQuoted) {
      parts.push(text.slice(from, at));
      from = at + 1;
    }
  }
  parts.push(text.slice(from));
  return parts;
}

const plain = (text: string) =>
  cleanText(
    text.replace(/\\([\\;,:nN])/g, (_all, one: string) =>
      one.toLowerCase() === 'n' ? '\n' : one
    )
  );

/** Throws if the bytes are no text, instead of filling in other characters. */
const decode = (bytes: Uint8Array, name = 'utf-8') =>
  new TextDecoder(name, { fatal: true }).decode(bytes);

/** "=C3=A1" stands for two bytes. Old phones write names like this. */
function fromQuoted(value: string, settings: string[]): string {
  const bytes = value
    .split(/(=[0-9a-f]{2})/i)
    .map((part, at) =>
      at % 2 === 1 ? Buffer.from(part.slice(1), 'hex') : Buffer.from(part)
    );
  const charset = settings
    .find((one) => one.startsWith('CHARSET='))
    ?.slice('CHARSET='.length);
  return decode(Buffer.concat(bytes), charset);
}

const QUOTED = /^[^:]{0,200}QUOTED-PRINTABLE/i;

/** One after the other: a list of millions would take far more memory. */
function* linesIn(text: string): Generator<string> {
  let from = 0;
  for (const { 0: end, index } of text.matchAll(/\r\n|\n|\r/g)) {
    yield text.slice(from, index);
    from = index + end.length;
  }
  yield text.slice(from);
}

/** Long lines are cut in these files. This puts them together again. */
function* wholeLines(text: string): Generator<string> {
  // In parts, because a picture may have a hundred thousand of them.
  let parts: string[] = [];
  let isQuoted = false;
  for (const line of linesIn(text)) {
    const last = parts.length - 1;
    if (isQuoted && parts[last]?.endsWith('=')) {
      parts[last] = parts[last].slice(0, -1);
      parts.push(line);
    } else if (parts.length > 0 && /^[ \t]/.test(line)) {
      if (line.length > 1) parts.push(line.slice(1));
    } else {
      if (parts.length > 0) yield parts.join('');
      parts = line ? [line] : [];
      isQuoted = QUOTED.test(line);
    }
  }
  if (parts.length > 0) yield parts.join('');
}

/** Null if it has no name and value. */
function readLine(text: string): Line | null {
  const [head = '', value] = split(text, ':', '"', 2);
  if (value === undefined) return null;
  const [name = '', ...settings] = split(head, ';', '"', MOST_SETTINGS).map(
    (part) => part.trim().toUpperCase()
  );
  const isQuoted = settings.some((one) =>
    /^(?:ENCODING=)?QUOTED-PRINTABLE$/.test(one)
  );
  return {
    // "item1.TEL": only the part after the group counts.
    name: name.slice(name.lastIndexOf('.') + 1),
    settings,
    value: isQuoted ? fromQuoted(value, settings) : value,
  };
}

/** Null if it is no day of the calendar. */
function birthdayOf({ value, settings }: Line): string | null {
  const found = /^(\d{4}|--)-?(\d{2})-?(\d{2})(?:T.*)?$/.exec(value.trim());
  if (!found) return null;
  const [, year = '', month, day] = found;
  const omitted = settings
    .find((one) => one.startsWith('X-APPLE-OMIT-YEAR='))
    ?.split('=')[1];
  const hasYear = year !== '--' && year !== omitted;
  try {
    return asBirthday({
      birthday: `${hasYear ? `${year}-` : '--'}${month}-${day}`,
    });
  } catch (error) {
    // Written like a date, but no such day exists.
    if (error instanceof NotAllowed) return null;
    throw error;
  }
}

const firstLine = (text: string) => text.split('\n', 1)[0] ?? '';

/** These say nothing about the person. */
const ABOUT_THE_FILE = new Set(
  'VERSION PRODID REV SOURCE KIND PROFILE NAME CLASS SORT-STRING X-ABADR X-ABSHOWAS X-ABUID'.split(
    ' '
  )
);

/**
 * The lines between BEGIN and END. `left`: something found no place. No fields:
 * there is nothing to recognise anybody by.
 */
function readContact(lines: Line[]): {
  uid: string;
  fields: ContactFields | null;
  left: boolean;
} {
  let uid = '';
  let shown = '';
  let built = '';
  let left = false;
  let company = '';
  let birthday: string | null = null;
  const phones: string[] = [];
  const emails: string[] = [];
  const addresses: string[] = [];
  /** What has no field of its own still belongs to the person. */
  const more: string[] = [];
  const parts = (value: string) =>
    split(value, ';', '\\', MOST_PARTS).map((part) => plain(part).trim());

  for (const line of lines) {
    const { name, value } = line;
    const text = plain(value).trim();
    if (text === '' || ABOUT_THE_FILE.has(name)) continue;
    if (name === 'UID') uid = text;
    else if (name === 'FN') {
      if (!shown) shown = text;
      else if (shown !== text) more.push(text);
    } else if (name === 'N') {
      const [family, given, middle, before, after, ...rest] = parts(value);
      if (built || rest.some(Boolean)) left = true;
      if (built) continue;
      built = [before, given, middle, family, after].filter(Boolean).join(' ');
    } else if (name === 'ORG' && !company)
      company = parts(value).filter(Boolean).join(', ');
    else if (name === 'TEL') phones.push(text.replace(/^tel:/i, ''));
    else if (name === 'EMAIL') emails.push(text.replace(/^mailto:/i, ''));
    else if (name === 'ADR')
      addresses.push(parts(value).filter(Boolean).join(', '));
    else if (name === 'BDAY') {
      const day = birthdayOf(line);
      if (day && (!birthday || birthday === day)) birthday = day;
      else more.push(text);
    } else if (name === 'X-ABLABEL') {
      // Apple's own words for home, work and the like are written this way.
      if (!text.startsWith('_$!<')) left = true;
    } else if (
      ['NOTE', 'NICKNAME', 'TITLE', 'ROLE', 'URL', 'ORG'].includes(name)
    )
      more.push(text);
    else left = true;
  }
  const [first = '', ...others] = addresses.filter(Boolean);
  /** What is too long for its field stands whole in the note. */
  const within = (text: string, longest: number) => {
    if (text.length > longest) more.push(text);
    return text.slice(0, longest);
  };
  /** What is no number any more, but a text about one, goes there too. */
  const short = (all: string[], longest: number) => {
    const kept = new Set<string>();
    for (const line of all.flatMap((one) => one.split('\n'))) {
      const one = line.replace(/\s+/g, ' ').trim();
      if (!one || kept.has(one)) continue;
      if (one.length > longest || kept.size >= MOST_LINES) more.push(one);
      else kept.add(one);
    }
    return [...kept].join('\n');
  };
  const reach = {
    phones: short(phones, LONGEST.phone),
    emails: short(emails, LONGEST.email),
  };
  const isShort = first.length <= LONGEST.location;
  const address = isShort ? first : '';
  more.push(...(isShort ? others : [first, ...others]));
  // Whoever has no name is shown by something else, which is no name either.
  const shownBy = [company, reach.phones, reach.emails].map(firstLine);
  const isNamed = shown !== '' && (built !== '' || !shownBy.includes(shown));
  const called = firstLine(built) === shown ? built : isNamed ? shown : built;
  const known = called || company || reach.phones || reach.emails;
  // One without all of these must not stop a whole address book.
  const instead = known ? '' : firstLine(more[0] ?? address);
  if (!known && !instead) return { uid, fields: null, left: true };
  const given = {
    ...reach,
    name: called
      ? within(called, LONGEST.contactName)
      : instead.slice(0, LONGEST.contactName),
    company: within(company, LONGEST.company),
    birthday,
    address,
  };
  const note = more.join('\n');
  if (note.length > LONGEST.contactNote) left = true;
  return {
    uid,
    fields: contactFields({
      ...given,
      note: note.slice(0, LONGEST.contactNote),
    }),
    left,
  };
}

/** The file's own ID for the person, or one that is always the same for them. */
function idOf(uid: string, content: string): string {
  const own = /^(?:urn:uuid:)?([0-9a-f-]{36})(?![0-9a-z])/i
    .exec(uid)?.[1]
    ?.toLowerCase();
  if (isId(own)) return own;
  return copyId('vcard', uid || content);
}

function textOf(path: string): string {
  if (statSync(path).size > LARGEST_FILE) throw new BadFile('too-large');
  const bytes = readFileSync(path);
  const [first, second] = bytes;
  if (first === 0xff && second === 0xfe) return decode(bytes, 'utf-16le');
  if (first === 0xfe && second === 0xff) return decode(bytes, 'utf-16be');
  return decode(bytes);
}

/**
 * Reads and checks a whole file of contacts from another program. Throws before
 * anything is written. Bringing it in follows the rules of our own exports.
 */
export function readContacts(path: string, now: Date): Incoming {
  return readCards(() => textOf(path), now);
}

/** A contact from here, as it comes back from a file that we wrote. */
const asWritten = (contact: Contact): ContactFields | null =>
  readCards(() => contactsText([contact]), new Date(0)).contacts[0]?.fields ??
  null;

function readCards(content: () => string, now: Date): Incoming {
  const found: Incoming = { ...nothing(), asWritten };
  /** Who each ID stands for, by all that the file says about them. */
  const seen = new Map<string, Set<string>>();
  let open: Line[] | null = null;
  let begun = false;
  let count = 0;
  try {
    for (const text of wholeLines(content())) {
      const line = readLine(text);
      const mark =
        line && /^(?:BEGIN|END)$/.test(line.name)
          ? `${line.name}:${line.value.trim().toUpperCase()}`
          : null;
      if (mark === 'BEGIN:VCARD') {
        if (open) throw new Error('a contact inside another');
        open = [];
        begun = true;
        count++;
      } else if (!begun) throw new BadFile('not-ours');
      else if (mark === 'END:VCARD') {
        if (!open) throw new Error('an end without a start');
        const { uid, fields, left } = readContact(open);
        open = null;
        if (left) found.leftOut++;
        if (!fields) continue;
        const whole = JSON.stringify(fields);
        const id = idOf(uid, whole);
        const people = seen.get(id) ?? new Set();
        // The same person twice comes in once.
        if (people.has(whole)) continue;
        seen.set(id, people.add(whole));
        const created = now.getTime();
        found.contacts.push({
          id,
          fields,
          created,
          trash: false,
          moved: false,
        });
        if (entriesIn(found) > MOST.entries) throw new BadFile('too-large');
      } else if (open && open.length < MOST_IN_ONE) open.push(line ?? UNKNOWN);
      else if (open?.length === MOST_IN_ONE) open.push(UNKNOWN);
    }
  } catch (error) {
    if (error instanceof BadFile) throw error;
    // From the disk, for example. A text that can't be decoded has a code too.
    const { code } = error as NodeJS.ErrnoException;
    if (typeof code === 'string' && !code.startsWith('ERR_')) throw error;
    const why = begun ? 'damaged' : 'not-ours';
    throw new BadFile(why, `Contact ${count}: ${(error as Error).message}`);
  }
  if (open) throw new BadFile('incomplete');
  if (!begun) throw new BadFile('not-ours');
  // Several people with one ID: each gets their own, whatever their order.
  for (const one of found.contacts)
    if ((seen.get(one.id)?.size ?? 0) > 1)
      one.id = copyId(one.id, JSON.stringify(one.fields));
  return found;
}
