import { type Repeat, type Rule, ruleText, WEEKDAYS, WORKDAYS } from '../../domain/repeat';
import type { MessageKey } from '../i18n/en';
import { dateLocale, showDate } from './dates';

type Translate = (key: MessageKey, values?: Record<string, string | number>) => string;
const UNITS = { MINUTELY: 'minute', HOURLY: 'hour', DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' } as const;
const QUARTERS = new Set(['1,4,7,10', '3,6,9,12']);

/** A rule in words. `plain` leaves out remarks, so it can be typed back. With `day`, the day it counts from fills in what the rule leaves open. */
export function repeatWords(rule: Rule, t: Translate, language: string, day?: string, plain = false) {
  const locale = dateLocale(language);
  const join = (items: string[]) => new Intl.ListFormat(language, { type: 'conjunction' }).format(items);
  const weekday = (code: string) => new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(Date.UTC(2024, 0, 1 + WEEKDAYS.findIndex((item) => item === code)));
  const month = (n: number) => new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(Date.UTC(2024, n - 1, 1));
  const date = (n: number, at: number) => (language === 'vi' ? `${n} tháng ${at}` : `${n} ${month(at)}`);
  const order = (n: number, name: string) => t('repeat.place', { order: t(n === -1 ? 'repeat.order.last' : `repeat.order.${n as 1 | 2 | 3 | 4 | 5}`), day: name });
  let { days, monthDays } = rule;
  let { months } = rule;
  const { freq, interval, positions } = rule;
  const quarterly = freq === 'MONTHLY' && ((interval === 1 && QUARTERS.has(months.join())) || (interval % 3 === 0 && !months.length));
  if (quarterly) months = [];
  const custom = () => t('repeat.custom', { rule: ruleText(rule) });
  const bare = !days.length && !monthDays.length;
  if (day && bare && freq === 'WEEKLY') days = [WEEKDAYS[(new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7]!];
  if (day && bare && (freq === 'MONTHLY' || (freq === 'YEARLY' && months.length < 2))) monthDays = [Number(day.slice(8))];
  if (day && freq === 'YEARLY' && bare && !months.length) months = [Number(day.slice(5, 7))];
  const unit = quarterly ? 'quarter' : UNITS[freq];
  const n = quarterly && interval > 1 ? interval / 3 : interval;
  const every = n === 1 ? t(`repeat.every.${unit}`) : t(`repeat.many.${unit}`, { n });
  const workdays = days.join() === WORKDAYS;
  let on: string[] = [];
  if (positions.length) {
    if (!workdays || positions.length > 1 || monthDays.length || months.length || positions[0]! < -1 || positions[0]! > 5) return custom();
    on = [order(positions[0]!, t('repeat.workday'))];
  } else if (days.length && monthDays.length) return custom();
  else if (freq === 'WEEKLY') {
    if (months.length) return custom();
    if (workdays && interval === 1) return limits(t('repeat.weekdays'));
    on = days.map(weekday);
  } else if (days.length) {
    if (freq !== 'MONTHLY' || months.length || days.some((item) => item.length === 2 || (item.startsWith('-') && !item.startsWith('-1')))) return custom();
    on = days.map((item) => order(Number(item.slice(0, -2)), weekday(item.slice(-2))));
  } else if (freq === 'YEARLY') {
    if (monthDays.length === 1 && months.length === 1) on = monthDays[0] === -1 ? [t('repeat.lastOf', { month: month(months[0]!) })] : monthDays[0]! > 0 ? [date(monthDays[0]!, months[0]!)] : [];
    if (!on.length && (months.length || monthDays.length)) return custom();
  } else if (freq === 'MONTHLY') {
    if (months.length) return custom();
    on = monthDays.map((item) => (item === -1 ? t('repeat.lastDay') : item < 0 ? t('repeat.fromEnd', { n: -item }) : t('repeat.day', { n: item })));
  } else if (monthDays.length || months.length) return custom();
  const text = on.length ? t('repeat.on', { every, days: join(on) }) : every;
  return limits(!plain && freq === 'MONTHLY' && monthDays.some((item) => item > 28) ? `${text} (${t('repeat.short')})` : text);

  function limits(what: string) {
    if (rule.count) return `${what}, ${t('repeat.times', { n: rule.count })}`;
    return rule.until ? `${what}, ${t('repeat.until', { date: language === 'vi' ? rule.until.split('-').reverse().map(Number).join('/') : showDate(rule.until, language) })}` : what;
  }
}

/** What was changed in single days, for the history and for one line of text. */
export function repeatChanges(repeat: Repeat, t: Translate, language: string) {
  const list = (days: string[]) => days.slice(-3).map((day) => showDate(day, language)).join(', ');
  return [
    ...(repeat.skipped.length ? [t('repeat.skippedDays', { days: list(repeat.skipped) })] : []), ...(repeat.moved.length ? [t('repeat.movedDays', { days: list(repeat.moved) })] : []),
    ...(repeat.done ? [t('repeat.done', { date: showDate(repeat.done, language) })] : []),
  ];
}
