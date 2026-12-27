import type { Collection } from '../db/store';
import type { Field, RecordData } from './fields';
import { normalized } from './unicode';

/** The contacts field for it. Holds 1990-05-04, or --05-04 when the year is not known. */
export const BIRTHDAY: Field = { key: 'birthday', label: 'Birthday', type: 'text' };
const LABEL = /^(birthday|date of birth|birth date|sinh nhật|ngày sinh)$/i;
const DAY = 86_400_000;
const STORED = /^(\d{4}|-)-(\d{2})-(\d{2})$/;

/** The birthday field, also when the person made their own before Lumen had one. */
export const birthdayField = (fields: Field[]) => fields.find((field) => field.key === BIRTHDAY.key)
  ?? fields.find((field) => (field.type === 'text' || field.type === 'date') && LABEL.test(field.label.trim()));
export const isBirthday = (collection: Pick<Collection, 'kind' | 'fields'> | undefined, field: Field) =>
  collection?.kind === 'contacts' && birthdayField(collection.fields)?.key === field.key;

export interface Birthday { year?: number; month: number; day: number }

/** Whether the day exists. 29 February counts when the year is unknown. */
function real({ year = 2000, month, day }: Birthday) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return year >= 1000 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
const two = (value: number) => String(value).padStart(2, '0');
const stored = ({ year, month, day }: Birthday) => `${year ?? '-'}-${two(month)}-${two(day)}`;

/** A stored birthday in parts, or null for anything else. */
export function birthdayOf(value: unknown): Birthday | null {
  const parts = typeof value === 'string' ? STORED.exec(value.trim()) : null;
  if (!parts) return null;
  const birthday = { ...(parts[1] !== '-' && { year: Number(parts[1]) }), month: Number(parts[2]), day: Number(parts[3]) };
  return real(birthday) ? birthday : null;
}

/** The next time it comes round, counted in calendar days. Without a 29 February it is on 28 February. */
export function nextBirthday({ year, month, day }: Birthday, today: string) {
  const start = Date.parse(`${today}T00:00:00Z`);
  const on = (when: number) => Date.UTC(when, month - 1, real({ year: when, month, day }) ? day : 28);
  let when = Number(today.slice(0, 4));
  if (on(when) < start) when += 1;
  const age = year === undefined ? 0 : when - year;
  return { date: new Date(on(when)).toISOString().slice(0, 10), days: Math.round((on(when) - start) / DAY), ...(age > 0 && { age }) };
}

const MONTHS = ['jan(?:uary)?', 'feb(?:ruary)?', 'mar(?:ch)?', 'apr(?:il)?', 'may', 'june?', 'july?', 'aug(?:ust)?', 'sept?(?:ember)?', 'oct(?:ober)?', 'nov(?:ember)?', 'dec(?:ember)?'];
const MONTH = `(?:${MONTHS.join('|')})(?!\\p{L})`;
const monthOf = (name: string) => MONTHS.findIndex((pattern) => new RegExp(`^${pattern}$`, 'i').test(name)) + 1;
/** Ways a day is written, each with the named parts it has. */
const FORMS = [
  '(?<y>\\d{4}|-)-(?<m>\\d{2})-(?<d>\\d{2})',
  `(?<d>\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?\\s+(?<name>${MONTH})\\.?(?:,?\\s+(?<y>\\d{4}))?`,
  `(?<name>${MONTH})\\.?\\s+(?<d>\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(?<y>\\d{4}))?`,
  '(?:ngày\\s+)?(?<d>\\d{1,2})\\s+(?:tháng|thg)\\s*(?<m>\\d{1,2})(?:,?\\s*(?:năm\\s*)?(?<y>\\d{4}))?',
  '(?<d>\\d{1,2})(?<sep>[/.-])(?<m>\\d{1,2})(?:\\k<sep>(?<y>\\d{4}))?',
];
const EXACT = FORMS.map((form) => new RegExp(`^${form}$`, 'iu'));
const INSIDE = FORMS.map((form) => new RegExp(`(?<![\\p{L}\\d/.-])${form}(?![\\p{L}\\d]|[/.-]\\d)`, 'giu'));

/** 4/5 is only read when it cannot be the other way round, or when the writer puts the day first. */
function read({ y, m, d, name, sep }: Record<string, string | undefined>, dayFirst: boolean) {
  let [month, day] = [name ? monthOf(name) : Number(m), Number(d)];
  if (sep && !dayFirst && month !== day) {
    if (day <= 12 && month <= 12) return null;
    if (month > 12) [month, day] = [day, month];
  }
  const birthday = { ...(y && y !== '-' && { year: Number(y) }), month, day };
  return real(birthday) ? birthday : null;
}

/** What a person or a program wrote, as it is stored, or null when it is not one clear day. */
export function parseBirthday(text: string, dayFirst = false) {
  const clean = normalized(text.trim());
  for (const form of EXACT) {
    const birthday = form.exec(clean)?.groups;
    const found = birthday && read(birthday, dayFirst);
    if (found) return stored(found);
  }
  return null;
}

/** A model's birthday as it is stored. One that is not a clear day is left out, so the rest of the contact is kept. */
export function tidyBirthday(collectionId: string, data: RecordData): RecordData {
  const value = data[BIRTHDAY.key];
  if (collectionId !== 'default-contacts' || typeof value !== 'string') return data;
  return { ...data, [BIRTHDAY.key]: parseBirthday(value) };
}

const WORD = /(?<!\p{L})(?:birthday|b-?day|birth date|date of birth|dob|born(?: on)?|sinh nhật|ngày sinh|sinh ngày)(?!\p{L})/giu;
const VIETNAMESE = /sinh/i;
export const saysBirthday = (text: string) => normalized(text).search(WORD) >= 0;

/** Days written close to the word birthday, each with the line it stands in. The year of a party is not a year of birth. */
export function birthdaysIn(text: string, thisYear: number) {
  const found: { value: string; line: string }[] = [];
  for (const raw of normalized(text).split('\n')) {
    const line = raw.trim();
    for (const word of line.matchAll(WORD)) {
      const [from, to] = [word.index, word.index + word[0].length];
      const near = INSIDE.flatMap((form) => [...line.matchAll(form)]).flatMap((match) => {
        const end = match.index + match[0].length;
        const between = match.index >= to ? line.slice(to, match.index) : line.slice(end, Math.max(end, from));
        // Another number in between is more likely what the word is about.
        const birthday = (match.index >= to || end <= from) && between.length <= 40 && !/\d/.test(between) ? read(match.groups!, VIETNAMESE.test(word[0])) : null;
        return birthday ? [{ gap: between.length + (end <= from ? 15 : 0), birthday }] : [];
      }).sort((a, b) => a.gap - b.gap)[0];
      if (!near) continue;
      const { year, ...rest } = near.birthday;
      const value = stored(year !== undefined && year < thisYear - 1 ? near.birthday : rest);
      if (!found.some((item) => item.value === value)) found.push({ value, line });
    }
  }
  return found;
}
