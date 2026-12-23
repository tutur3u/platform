import { normalized } from './unicode';

// Words that say nothing about what a text is about, in English and unaccented Vietnamese.
const words = (text: string) => new Set(text.split(' '));

const STOP = words(
  'a an and are as at be but by for from has have he her his i if in is it its of on or our she so that the their them then there these they this to was we were what when which who will with you your not no can do does did just than too very also into out up about over after before more most other some such only own same both each any all been being how why where while would should could may might must shall us me my him am ' +
    'va la cua cho voi trong mot nhung cac cung den tu o khi thi ma da se dang duoc bi nay do day kia nhu neu nen vi sao nao gi ai khong co con ra vao len xuong lai moi het rat qua de ve theo tren duoi sau truoc ngoai giua boi hay hoac tuy nhieu it nua van chi ta toi minh anh em ong ba ho no chung'
);
const GENERIC = words(
  'note notes untitled new page doc docs document documents draft copy misc todo todos list lists item items meeting meetings task tasks idea ideas test temp template stuff thing things general summary ghi chu cuoc hop danh sach tai lieu nhap mau'
);
const DATE = words(
  'january february march april june july august september sept october november december jan feb mar apr jun jul aug sep oct nov dec monday tuesday wednesday thursday friday saturday sunday mon tue wed thu fri sat sun today yesterday tomorrow week month year day thang nam ngay tuan quy'
);
const ORDINAL = /^\d+(st|nd|rd|th)$/;

/** Lower-cases, strips accents (Vietnamese included) and splits into letter and digit runs. */
export function fold(text: string): string[] {
  return wordsOf(unmarked(text));
}
/** The two steps of `fold`, for a long text that is cut into pieces in between. */
export const unmarked = (text: string) => normalized(text.toLowerCase(), 'NFKD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');
export const wordsOf = (plain: string): string[] => plain.match(/[\p{L}\p{N}]+/gu) ?? [];

/** Whether a folded word says what a text is about. */
export function content(token: string): boolean {
  return (
    token.length >= 2 &&
    /\p{L}/u.test(token) &&
    !STOP.has(token) &&
    !GENERIC.has(token) &&
    !DATE.has(token) &&
    !ORDINAL.test(token)
  );
}
