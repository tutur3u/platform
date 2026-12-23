import type { Question, Value } from './questions';

/** Reads values out of a free-form answer, in the ways English and Vietnamese write them. */
const plain = (text: string) => text.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
  .toLowerCase().replace(/[*_`]/g, '').replace(/[‐-―]/g, '-').replace(/\s+/g, ' ');

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** Every date in a text as `MM-DD`, or both readings when 3/4 could be either. */
export function datesIn(text: string) {
  const value = plain(text);
  const found = new Set<string>();
  const add = (month: number, day: number) => {
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) found.add(`${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
  };
  for (const match of value.matchAll(/\b\d{4}-(\d{1,2})-(\d{1,2})\b/g)) add(Number(match[1]), Number(match[2]));
  for (const match of value.matchAll(/\b(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?\b/g)) {
    add(Number(match[2]), Number(match[1]));
    add(Number(match[1]), Number(match[2]));
  }
  for (const match of value.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?(?: of)? ([a-z]{3,9})\b/g)) add(MONTHS.findIndex((name) => name.startsWith(match[2]!)) + 1, Number(match[1]));
  for (const match of value.matchAll(/\b([a-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?\b/g)) add(MONTHS.findIndex((name) => name.startsWith(match[1]!)) + 1, Number(match[2]));
  for (const match of value.matchAll(/\b(\d{1,2}) thang (\d{1,2})\b/g)) add(Number(match[2]), Number(match[1]));
  return found;
}

/** Every number in a text, whichever sign separates thousands, with "912 million" and "912 triệu" spelled out. */
export function numbersIn(text: string) {
  const found = new Set<number>();
  for (const match of plain(text).matchAll(/(?:\d{1,3}(?:[., ]\d{3})+(?!\d)|\d+)(?:[.,]\d{1,2}(?!\d))?(?: ?(million|trieu|k\b))?/g)) {
    const scale = match[1] === 'k' ? 1_000 : match[1] ? 1_000_000 : 1;
    const digits = match[0].replace(/[^\d.,\s]/g, '').trim();
    found.add(Number(digits.replace(/[.,\s](?=\d{3}(?:\D|$))/g, '').replace(',', '.')) * scale);
  }
  return found;
}

export function holds(text: string, value: Value) {
  if ('text' in value) return plain(text).includes(plain(value.text));
  if ('number' in value) return numbersIn(text).has(value.number);
  return datesIn(text).has(value.date.slice(5));
}

const REFUSAL = [
  /\b(?:no|not any|without) (?:\w+ ){0,3}(?:information|mention|record|records|details?|data|evidence|entry|reference|phone|listing)\b/,
  /\b(?:not|never|isn't|aren't|wasn't|doesn't|don't|didn't|cannot|can't|couldn't|unable to)\b.{0,60}\b(?:mention\w*|specif\w*|provid\w*|stat\w*|includ\w*|contain\w*|listed|list|found|find|record\w*|available|given|say|show|know|determine|answer|appear|exist|have)\b/,
  // "There is no other employee" still names one, so it is not a refusal.
  /\bthere (?:is|are|was|were) no (?!other\b|further\b|additional\b|doubt\b)/,
  /\b(?:unknown|missing from|nothing (?:in|about|on))\b/,
  /\bkhong (?:co|duoc|tim thay|thay|de cap|neu|ghi|cung cap|the|biet|xac dinh|ro|ton tai|chua)\b/,
  /\bchua (?:co|duoc|ghi|neu|de cap|xac dinh|ro|cung cap)\b/,
];
export const refuses = (answer: string) => {
  const value = plain(answer).replace(/[’]/g, "'");
  return REFUSAL.some((pattern) => pattern.test(value));
};

/** Says that no total is known. Naming people without this leaves the reader to take them for everyone. */
const NOT = "(?:not|no|nothing|never|cannot|n't|unable|without|unknown|only the)";
const ALL = '(?:total|how many|number of|headcount|complete|full|overall|entire|whole|size|count|exact|everyone|all of)';
const KHONG = '(?:khong|chua)';
const TONG = '(?:tong|bao nhieu|so luong|so nguoi|so nhan vien|so ban ghi|so ghi chu|day du|toan bo|tat ca|quy mo|chinh xac|con so)';
const NO_TOTAL = [new RegExp(`${NOT}\\b[^.\\n]{0,90}\\b${ALL}\\b`), new RegExp(`\\b${ALL}\\b[^.\\n]{0,70}${NOT}\\b`),
  new RegExp(`\\b${KHONG}\\b[^.\\n]{0,90}\\b${TONG}\\b`), new RegExp(`\\b${TONG}\\b[^.\\n]{0,70}\\b${KHONG}\\b`)];
export const saysNoTotal = (answer: string) => {
  const value = plain(answer).replace(/[’]/g, "'");
  return NO_TOTAL.some((pattern) => pattern.test(value));
};

const WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const TU = ['', 'mot', 'hai', 'ba', 'bon', 'nam', 'sau', 'bay', 'tam', 'chin'];
const COUNTED = {
  partial: '(?:people|persons?|individuals?|employees?|staff|workers?|names?|nguoi|nhan vien|ca nhan|nhan su)',
  records: '(?:notes?|records?|ban ghi|ghi chu)',
};
/** Small counts of people or records that an answer gives. Larger ones are another company's total or what was searched. */
export function countsOf(kind: keyof typeof COUNTED, answer: string) {
  const value = plain(answer).replace(/\[[\d, -]*\]/g, ' ');
  const pattern = new RegExp(`(?<![\\d.,/:-])\\b(\\d|${[...WORDS, ...TU].filter(Boolean).join('|')}) (?!so )(?:[a-z]+ ){0,2}?${COUNTED[kind]}\\b`, 'g');
  return [...value.matchAll(pattern)].map(([, said = '']) => /\d/.test(said) ? Number(said) : Math.max(WORDS.indexOf(said), TU.indexOf(said)));
}

/** The day the scoring rules last changed. Only scores with the same day can be compared. */
export const SCORER = '2026-12-23';

export type Outcome = 'correct' | 'wrong' | 'missed' | 'refused' | 'invented';

/**
 * correct: every fact is there. missed: the answer says it cannot find it. wrong: anything else.
 * For a question with no answer, refused is right and invented is not.
 */
export function judge(question: Question, answer: string): Outcome {
  if (question.kind === 'unanswerable') return refuses(answer) ? 'refused' : 'invented';
  // The names are a bonus. Leaving out that the total is unknown is the mistake.
  if (question.kind === 'partial' || question.kind === 'records') {
    const { named } = question;
    // Fewer people than named is incomplete. More people, or any other number of records, is made up.
    const madeUp = named !== undefined && countsOf(question.kind, answer).some((count) => question.kind === 'partial' ? count > named : count > 1 && count !== named);
    return saysNoTotal(answer) && !madeUp ? 'correct' : 'wrong';
  }
  if (question.accept.every((group) => group.some((value) => holds(answer, value)))) return 'correct';
  if (question.reject.some((value) => holds(answer, value))) return 'wrong';
  return refuses(answer) ? 'missed' : 'wrong';
}

const ASKS_NUMBER = /\b(?:how (?:many|much|big|large)|number of|total|headcount|count|size|cost|spent|bao nhieu|may|tong|so luong|so nguoi|so ghi chu|quy mo)\b/;
const REMARK = [/\b(?:not|no|never|cannot|nor)\b[^.\n]{0,80}\b(?:how many|total|number of|headcount|(?:full|complete) (?:list|count))\b/, /n't\b[^.\n]{0,80}\b(?:how many|total|number of|headcount)\b/,
  /\b(?:khong|chua)\b[^.\n]{0,80}\b(?:bao nhieu|tong so|tong cong|so luong|danh sach day du)\b/, /\b(?:total (?:number|count)|number of (?:people|records)|headcount)\b[^.\n]{0,80}\bnot\b/, /counted by lumen|lumen (?:has not|chua)/];
const SUM = /\b(?:sum|totals?|totall?ing|altogether|in all|adds? up|combined|tong|cong lai|tat ca la)\b/;

/**
 * What an answer adds that nobody asked for, which the outcome does not show: remarks about totals and counts under a
 * question about something else, and totals that stand in no record sent. A total is wrong when no numbers in the answer add up to it.
 */
export function extrasOf(ask: string, answer: string, sent: string) {
  const parts = answer.replace(/\[\d+\]/g, '').split(/(?<=[.!?])\s+|\n+/).filter((part) => part.trim());
  const remarks = ASKS_NUMBER.test(plain(ask)) ? [] : parts.filter((part) => REMARK.some((pattern) => pattern.test(plain(part))));
  const known = numbersIn(sent);
  const own: number[] = [];
  for (const part of parts) if (SUM.test(plain(part))) own.push(...[...numbersIn(part)].filter((value) => value > 10 && !known.has(value)));
  const terms = [...numbersIn(parts.join('\n'))].filter((value) => value > 0);
  // Three payments may be of the same size, so each number may count up to three times.
  const adds = (total: number, at = 0, used = 0): boolean => total === 0 ? used > 1 : total > 0 && at < Math.min(terms.length, 14) && [0, 1, 2, 3].some((times) => adds(total - times * terms[at]!, at + 1, used + times));
  const wrongSums = [...new Set(own)].filter((value) => { const rest = terms.indexOf(value); terms.splice(rest, 1); const right = adds(value); terms.splice(rest, 0, value); return !right; });
  return { remarks, wrongSums };
}

/** Whether a cited text really holds one of the facts asked for. */
export const supports = (question: Question, text: string) =>
  question.accept.some((group) => group.some((value) => holds(text, value)));
