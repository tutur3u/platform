import type { Locale } from '../generate/types';
import { dayOf } from '../ui/lib/dates';
import type { AskKind, AskPick, AskQuestion, AskValue } from './types';

/** Questions that are answered with an amount, or with days written as YYYY-MM-DD. */
export const asksDays = (kind: AskKind) => kind === 'date' || kind === 'dates';
export const asksValue = (kind: AskKind) => asksDays(kind) || kind === 'number' || kind === 'slider';

const LARGEST = 1e12;
/** Without the long tail that a slider's steps leave behind. */
export const rounded = (value: number) => Number(value.toFixed(6));

/** A value of the kind that is asked for, or undefined for anything else. */
function read(kind: AskKind, given: unknown): AskValue | undefined {
  const text = typeof given === 'number' ? String(given) : typeof given === 'string' ? given.trim() : '';
  if (!text) return undefined;
  if (asksDays(kind)) return dayOf(text) === null ? undefined : text;
  const value = Number(text);
  return Number.isFinite(value) && Math.abs(value) <= LARGEST ? rounded(value) : undefined;
}

type Limits = Pick<AskQuestion, 'kind' | 'min' | 'max'>;
/** Why a value is no answer to the question: `order` is a last day before the first one. */
export function wrongValue({ kind, min, max }: Limits, { value, until }: Pick<AskPick, 'value' | 'until'>): 'kind' | 'limits' | 'order' | undefined {
  if (!asksValue(kind) || value === undefined || read(kind, value) !== value) return 'kind';
  if (until !== undefined && (kind !== 'dates' || read(kind, until) !== until)) return 'kind';
  if (until !== undefined && until < value) return 'order';
  return [value, until].some((each) => each !== undefined && ((min !== undefined && each < min) || (max !== undefined && each > max))) ? 'limits' : undefined;
}

/** What a stored question must have to be shown as one of these. */
export const soundValue = ({ kind, min, max, step }: AskQuestion) => [min, max].every((each) => each === undefined || read(kind, each) === each)
  && (kind !== 'slider' || (min !== undefined && max !== undefined && min < max && typeof step === 'number' && step > 0));

/** The limits of a call, as far as they make sense. A limit that does not is left out, as the person can always write something else. */
export function valueQuestion(kind: AskKind, given: { min?: unknown; max?: unknown; step?: unknown; unit?: string; recommended: readonly string[] }): Omit<AskQuestion, 'question'> {
  let [min, max] = [read(kind, given.min), read(kind, given.max)];
  if (min !== undefined && max !== undefined && min >= max) min = max = undefined;
  let step: number | undefined;
  if (kind === 'slider') {
    const span = typeof min === 'number' && typeof max === 'number' ? max - min : 0;
    const wanted = read(kind, given.step);
    step = typeof wanted === 'number' && wanted > 0 && span / wanted >= 1 && span / wanted <= 1_000 ? wanted : rounded(10 ** Math.floor(Math.log10(span / 20)));
    // Without two ends there is nothing to slide between.
    if (!(span > 0 && step > 0)) { kind = 'number'; step = undefined; }
  }
  const [value, until] = given.recommended.map((each) => read(kind, each));
  const best = { ...(value !== undefined && { value }), ...(kind === 'dates' && typeof until === 'string' && { until }) };
  return {
    kind, ...(min !== undefined && { min }), ...(max !== undefined && { max }), ...(step !== undefined && { step }),
    ...(given.unit && !asksDays(kind) && { unit: given.unit }), ...(!wrongValue({ kind, min, max }, best) && { suggested: best }),
  };
}

const RANGE = {
  en: { both: 'From {min} to {max}', min: 'At least {min}', max: 'At most {max}', since: 'From {min}', until: 'Until {max}', days: '{min} to {max}' },
  vi: { both: 'Từ {min} đến {max}', min: 'Ít nhất {min}', max: 'Nhiều nhất {max}', since: 'Từ {min}', until: 'Đến {max}', days: '{min} đến {max}' },
} as const satisfies Record<Locale, object>;
const fill = (text: string, min: string, max: string) => text.replace('{min}', () => min).replace('{max}', () => max);
const WEEKDAYS = { en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], vi: ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'] } as const satisfies Record<Locale, object>;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "Friday, 25 December 2026". Written here and not by the browser, as the server has to write exactly the same as the page. */
function dayInWords(day: string, locale: Locale) {
  const time = dayOf(day);
  if (time === null) return day;
  const at = new Date(time);
  const [date, month, year] = [at.getUTCDate(), at.getUTCMonth(), at.getUTCFullYear()];
  return `${WEEKDAYS[locale][at.getUTCDay()]}, ${locale === 'vi' ? `ngày ${date} tháng ${month + 1} năm ${year}` : `${date} ${MONTHS[month]} ${year}`}`;
}
/** As a message has it: digits as they are, and days in words. */
const plain = ({ kind, unit }: AskQuestion, locale: Locale) => (value: AskValue) => asksDays(kind) ? dayInWords(String(value), locale) : `${value}${unit ? ` ${unit}` : ''}`;

/** The answer, such as "50 km" or two days. `show` writes one value. */
export function valueText(item: AskQuestion, { value, until }: Pick<AskPick, 'value' | 'until'>, locale: Locale, show = plain(item, locale)) {
  if (value === undefined) return '';
  return until === undefined || until === value ? show(value) : fill(RANGE[locale].days, show(value), show(until));
}

/** What is allowed, such as "From 5 to 100 km". Empty without limits. That an amount is not below 0 goes without saying, until somebody enters one: `all` says it too. */
export function limitsText(item: AskQuestion, locale: Locale, show = plain(item, locale), all = false) {
  const { kind, max } = item;
  const min = kind === 'number' && item.min === 0 && !all ? undefined : item.min;
  if (min === undefined && max === undefined) return '';
  const [words, days] = [RANGE[locale], asksDays(kind)];
  const text = min !== undefined && max !== undefined ? words.both : min !== undefined ? days ? words.since : words.min : days ? words.until : words.max;
  return fill(text, min === undefined ? '' : show(min), max === undefined ? '' : show(max));
}
