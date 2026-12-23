import type { Field } from '../domain/fields';
import { plain } from '../mind/names';

/** A field that holds a way to reach someone, by its name. It is left out whole, however its value is written. */
const REACH = /(?:^| )(?:e ?mails?|mail|phones?|telephones?|tel|mobile|cell|fax|whatsapp|zalo|telegram|address(?:es)?|contact (?:number|details|info)|thư điện tử|điện thoại|sđt|đt|di động|địa chỉ)(?: |$)/u;
export const reaches = ({ key, label }: Pick<Field, 'key' | 'label'>) => [key, label].some((name) => REACH.test(plain(name).replace(/[\s_:.\-/]+/gu, ' ').trim()));

// Every repeat has a limit, so reading a text takes time in proportion to its length.
const EMAIL = /[\p{L}\p{N}._%+'-]{1,64}[^\S\n]?(?:@|%40)[^\S\n]?[\p{L}\p{N}.-]{1,190}\.\p{L}{2,24}/giu;
/** A day with its year, which can look like a number to call. */
const DAY = /((?<![\d+]|\d[.-])(?:(?:19|20)\d{2}[-.](?:0?[1-9]|1[0-2])[-.](?:0?[1-9]|[12]\d|3[01])|(?:0?[1-9]|[12]\d|3[01])[-.](?:0?[1-9]|1[0-2])[-.](?:19|20)\d{2})(?![.-]?\d))/u;
const DIGITS = /(?<!\p{N})(?:\+[^\S\n]?)?\(?\d(?:(?:[^\S\n]|[().‐-–-]){0,3}\d){6,16}(?!\p{N})/gu;
const CALL = /(?:phone|mobile|tel|call|text|fax|whatsapp|zalo|sđt|đt|gọi|điện thoại|số máy)[\s.:]{0,4}$/iu;

/** Whether a run of at least seven digits is a number to call. When it could be either, it counts as one: no field needs it. */
function calls(run: string, before: string) {
  const value = run.includes(')') ? run : run.replace('(', '');
  const digits = value.replace(/\D/g, '');
  if (/^[+(0]/.test(value) || CALL.test(before)) return true;
  // 45.000.000, 45 000 000 and 2019 – 2023 are an amount and years.
  if (/^[1-9]\d{0,2}(?:\.\d{3})+$/.test(value)) return digits.startsWith('84') && digits.length === 11;
  if (/^[1-9]\d{0,2}(?:\s\d{3})*\s000$/.test(value) || /^(?:19|20)\d{2}\D+(?:19|20)\d{2}$/.test(value)) return false;
  return /\D/.test(value) || (digits.length > 8 && !digits.endsWith('000'));
}

/**
 * A text without e-mail addresses and phone numbers, whoever they belong to. A street address inside a sentence is not
 * recognised.
 */
export function withoutContactDetails(text: string) {
  const plainer = text.replace(/\p{Cf}/gu, '').replace(/[（）＋－．０-９＠]/g, (sign) => String.fromCharCode(sign.charCodeAt(0) - 0xfee0)).replace(EMAIL, ' ');
  return plainer.split(DAY).map((part, index) => index % 2 ? part
    : part.replace(DIGITS, (value: string, at: number) => calls(value, part.slice(Math.max(0, at - 20), at)) ? ' ' : value)).join('');
}
