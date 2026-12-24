import { parseBirthday } from '../domain/birthday';
import type { Field } from '../domain/fields';
import { otherWay, readDay } from './days';
import { escape, fieldNames, lower, placeOf, says, tidy, vietnamese } from './words';

/**
 * Reads a value out of the sentence it stands in. Every reader answers null when the words leave a doubt about the value:
 * a piece of a longer number or name, a number that means two things, a value that is said to be the old one. A card
 * must never offer something else than what was said.
 */
const PHONE = /^[+(]?[\d\s().-]{6,24}$/;
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]{2,}$/;
export const isEmail = (field: Field) => fieldNames(field).some((name) => /^e-?mail/.test(name));
export const isPhone = (field: Field) => fieldNames(field).some((name) => /(?:phone|điện thoại)$/.test(name));
/** Words that stand for a value without being one. */
const VAGUE = new Set(['unknown', 'none', 'nothing', 'nobody', 'no one', 'gone', 'missing', 'empty', 'same', 'the same', 'new', 'there', 'here', 'home', 'it', 'that', 'this', 'him', 'her', 'them', 'tbd',
  'không có', 'chưa rõ', 'không rõ', 'trống', 'đó', 'đây', 'kia', 'nhà', 'nó', 'mới', 'ở đó', 'ở đây']);
/** Said right before a value, these make it the one that no longer counts. */
const FORMER = /(?<![\p{L}\p{N}])(?:from|instead of|rather than|than|before|old|từ|thay vì|thay cho|khỏi|trước)\s+(?:the\s+|a\s+)?$/iu;
const ABOUT = /(?<![\p{L}\p{N}])(?:about|around|approximately|roughly|almost|nearly|over|under|above|below|more than|less than|at least|at most|up to|between|khoảng|gần|hơn|dưới|trên|ít nhất|nhiều nhất|tối đa|tối thiểu|chừng|tầm)\s+(?:[$€£₫]\s*)?$/iu;
const TIMES = /^\s*(?:%|‰|½|(?:k|m|bn|tr|triệu|nghìn|ngàn|tỷ|tỉ|trăm|chục|tá|million|thousand|billion|hundred|dozen|per ?cent|phần trăm|rưỡi|and a half)(?![\p{L}\p{N}]))/iu;
const RANGE = /^\s*(?:to|or|and|đến|tới|hoặc|hay|và|[-–—])\s*\d/iu;

/** What a number can count without becoming another one. Any other word right after it may be "lakh" or "cents". */
const UNIT = /^(?:\p{Sc}|đồng|đ|vnđ|vnd|usd|eur|gbp|jpy|euros?|dollars?|pounds?|yen|kg|km|cm|pieces?|people|cái|chiếc|người)$/iu;
/** Words that go on with the sentence after a number. */
const ON = /^(?:for|on|at|by|to|from|since|but|is|now|today|again|là|rồi|nhé|ạ|cho|từ|nhưng|bây giờ|hôm nay)(?!\p{L})/iu;

/** What stands before and after a phrase, as it was typed. */
export function around(text: string, phrase: string) {
  const [clean, at] = [tidy(text), placeOf(text, phrase)];
  // A letter that gets longer in small letters would move every place after it.
  if (at < 0 || lower(clean).length !== clean.length) return null;
  const end = at + lower(phrase).length;
  return { before: clean.slice(0, at), typed: clean.slice(at, end), after: clean.slice(end) };
}

/** Whether the phrase is only a part of what stands there. */
function isPiece({ before, typed, after }: NonNullable<ReturnType<typeof around>>, day: boolean) {
  if (/[\p{L}\p{N}][-‐_/&@+.]$/u.test(before) || /^[-‐_/&@+.][\p{L}\p{N}]/u.test(after)) return true;
  if (/^[\d(+]/.test(typed) && /(?:\d[\s.,()/–-]*|[+#−-])$/.test(before)) return true;
  if (/\d$/.test(typed) && /^(?:[\s.,()/–-]*\d|\s*x\s*\d|\s*(?:ext|extension|máy lẻ)(?!\p{L}))/iu.test(after)) return true;
  return day && (/^[\s.,/-]*\d/.test(after) || /\d(?:st|nd|rd|th)?(?:\s+of)?\s*$/i.test(before));
}
/** A name that goes on with another word in capitals, before or after it. */
const goesOn = ({ before, after }: { before: string; after: string }, apart: readonly string[]) => {
  const next = /^\s+(\p{Lu}[\p{L}'’-]*)/u.exec(after)?.[1];
  const last = /\s(\p{Lu}[\p{L}'’-]*)\s+$/u.exec(before)?.[1];
  const free = (word: string | undefined) => !word || /^Record\d/.test(word) || apart.some((phrase) => phrase.split(' ').includes(lower(word)));
  return !free(next) || !free(last);
};

export function readNumber(text: string, comma: boolean): number | null {
  if (/^(?:0|[1-9]\d*)$/.test(text)) return Number(text);
  // 1.500.000 and 1,500,000 can only be read one way, and so can 1.5 and 0,125.
  if (/^[1-9]\d{0,2}([., ])\d{3}(?:\1\d{3})+$/.test(text)) return Number(text.replace(/[., ]/g, ''));
  if (/^[1-9]\d{0,2}(?:\.\d{3})+,\d+$/.test(text)) return Number(text.replaceAll('.', '').replace(',', '.'));
  if (/^[1-9]\d{0,2}(?:,\d{3})+\.\d+$/.test(text)) return Number(text.replaceAll(',', ''));
  if (/^(?:0[.,]\d+|[1-9]\d*[.,](?:\d{1,2}|\d{4,}))$/.test(text)) return Number(text.replace(',', '.'));
  // 1.500 is 1500 for a person who writes a decimal comma, and one and a half for another. 1,500 is the other way round.
  if (/^[1-9]\d{0,2} \d{3}$/.test(text) || (comma ? /^[1-9]\d{0,2}\.\d{3}$/ : /^[1-9]\d{0,2},\d{3}$/).test(text)) return Number(text.replace(/[., ]/g, ''));
  return null;
}

const [YES, NO] = ['yes|true|on|active|enabled|có|đúng|bật', 'no|false|off|inactive|disabled|tắt'];
/** A yes or no counts only as what the sentence ends with: "is off", "is paid", "đã xong". */
const ends = (text: string, words: string) => new RegExp(`(?:(?<![\\p{L}\\p{N}])(?:is|are|as|to|now|already|là|đã|đang|được|sang|thành)|[:=])\\s+(?:now\\s+|already\\s+|đã\\s+)?(?:${words})(?:\\s+(?:now|already|again|today|rồi))?\\s*[.!;,]*$`, 'iu').test(text);
export const meansYes = (field: Field, value: string) => new RegExp(`^(?:${YES})$`, 'iu').test(value) || fieldNames(field).includes(lower(value));
/** What a whole value says that stands where a yes or no belongs. Undefined when it says neither. */
export const yesOrNo = (text: string): boolean | undefined => new RegExp(`^(?:${YES}|done|xong|x|1)$`, 'iu').test(text) ? true : new RegExp(`^(?:${NO}|không|chưa|0)$`, 'iu').test(text) ? false : undefined;
export function readYes(field: Field, value: string, sentence: string): boolean | null {
  const [labels, text] = [fieldNames(field), lower(sentence)];
  const named = labels.some((label) => says(text, label));
  const [on, off, own] = [named && ends(text, YES), named && ends(text, NO), ends(text, labels.map(escape).join('|'))];
  const said = off ? false : on || own ? true : null;
  const given = new RegExp(`^(?:${NO}|không|chưa)$`, 'iu').test(value) ? false : meansYes(field, value) ? true : null;
  return said !== null && said === given ? said : null;
}

/** The value of a field that is stored as text, a number, a day or one of several choices, or null when it is not clear. */
export function readValue(field: Field, value: string, sentence: string, today: string, dayFirst = false): string | number | null {
  const place = around(sentence, value);
  if (!place) return null;
  const birthday = field.key === 'birthday';
  if (isPiece(place, field.type === 'date' || birthday) || FORMER.test(place.before) || VAGUE.has(lower(value))) return null;
  const ownWords = tidy(sentence).replace(/\p{Lu}[\p{L}'’-]*/gu, ' ');
  if (field.type === 'number') {
    // "1.500 đồng": the word after a number is its unit only when it is one, or the field is called so. "5 lakh" is another number.
    const [, figure = value, unit = ''] = /^(.*\d)\s*(\p{L}+|\p{Sc})$/u.exec(value) ?? [];
    if (ABOUT.test(place.before) || TIMES.test(place.after) || RANGE.test(place.after)) return null;
    const next = /^\s*(\p{L}+|\p{Sc})/u.exec(place.after)?.[1];
    const counts = (word: string) => UNIT.test(word) || fieldNames(field).some((name) => says(name, word));
    if ((unit && !counts(unit)) || (next && !counts(next) && !ON.test(place.after.trimStart()))) return null;
    return readNumber(figure, vietnamese(ownWords));
  }
  if (field.type === 'date') return readDay(value, today, dayFirst || vietnamese(ownWords));
  if (field.type === 'choice') {
    const name = (option: string) => lower(option.replaceAll('_', ' '));
    const option = field.options?.find((item) => name(item) === lower(value.replaceAll('_', ' ')));
    // "Open or closed" is no choice yet. "From open to closed" is.
    const others = field.options?.some((item) => item !== option && !name(option ?? '').includes(name(item)) && !FORMER.test(around(sentence, name(item))?.before ?? 'from '));
    return option && !others ? option : null;
  }
  if (isEmail(field)) return EMAIL.test(value) ? value : null;
  if (isPhone(field)) return PHONE.test(value) && value.replace(/\D/g, '').length >= 6 ? value : null;
  if (birthday) return parseBirthday(value, dayFirst || vietnamese(ownWords));
  return goesOn(place, fieldNames(field)) ? null : value;
}

/** Both days that a value such as 02/01/2027 can mean, or null when it is no such value. */
export function readBoth(field: Field, value: string, sentence: string, today: string): [string, string] | null {
  if (field.type !== 'date' && field.key !== 'birthday') return null;
  const first = readValue(field, value, sentence, today, true);
  const other = field.key === 'birthday' ? parseBirthday(otherWay(value), true) : readDay(otherWay(value), today, true);
  return typeof first === 'string' && other ? [first, other] : null;
}
