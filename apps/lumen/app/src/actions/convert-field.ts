import { otherWay, readDay } from '../chat-changes/days';
import { readNumber, yesOrNo } from '../chat-changes/values';
import { type Field, LIMITS, type RecordValue, relationIds } from '../domain/fields';
import { sameText } from '../domain/same-text';

/** 1.500.000 and 12,5 come from somebody who writes a decimal comma, 1,500,000 and 12.5 from somebody who does not. */
const COMMA = /^\d{1,3}(?:\.\d{3}){2,}$|^\d{1,3}(?:\.\d{3})+,\d+$|^\d+,(?:\d{1,2}|\d{4,})$/;
const POINT = /^\d{1,3}(?:,\d{3}){2,}$|^\d{1,3}(?:,\d{3})+\.\d+$|^\d+\.(?:\d{1,2}|\d{4,})$/;
const DAY = /^(\d{1,2})[/.-](\d{1,2})[/.-]\d{4}$/;

export interface Names {
  /** The record that a text names in the dataset that is linked to. */
  match: (text: string) => string | undefined;
  title: (id: string) => string | undefined;
}

/**
 * Reads the values of a field as another type. It gives undefined for one that does not say anything clear there: such a
 * value is never guessed. What 1.500 or 4/5/2026 means can only be told from the other values of the field.
 */
export function converter(from: Field, to: Field, values: readonly RecordValue[], { match, title }: Names): (value: RecordValue) => RecordValue | undefined {
  const texts = values.filter((value) => typeof value === 'string').map((value) => value.trim());
  const [comma, point] = [COMMA, POINT].map((style) => texts.some((text) => style.test(text)));
  const days = texts.flatMap((text) => { const found = DAY.exec(text); return found ? [[Number(found[1]), Number(found[2])] as const] : []; });
  const [dayFirst, monthFirst] = [days.some(([first]) => first > 12), days.some(([, second]) => second > 12)];

  const written = (value: RecordValue): string | undefined => {
    // Not by the type of the field: words can stand in one for yes or no since its type was changed by hand.
    if (typeof value === 'boolean') return 'yes';
    if (from.type !== 'relation') return String(value).trim();
    const names = relationIds(value).map(title);
    return names.every((name) => name) ? names.join(', ') : undefined;
  };
  const number = (text: string) => {
    const [minus, figure] = [text.startsWith('-') || text.startsWith('−'), text.replace(/^[-−]\s?/, '')];
    const one = /^[1-9]\d{0,2}([.,])\d{3}$/.exec(figure)?.[1];
    // A figure with one separator and three digits after it is read as the others in this field are written.
    const read = !one ? readNumber(figure, Boolean(comma)) : comma === point ? null : (one === ',') === comma ? Number(figure.replace(',', '.')) : Number(figure.replace(one, ''));
    return read === null || figure.replace(/\D/g, '').length > 15 ? undefined : minus ? -read : read;
  };
  const day = (text: string) => {
    // "Tomorrow" and "3 May" meant something on the day they were written, which nobody knows any more.
    if (!/\d{4}/.test(text)) return;
    if (!DAY.test(text)) return readDay(text, '2000-01-01') ?? undefined;
    if (dayFirst === monthFirst) return readDay(text, '2000-01-01') ?? undefined;
    return readDay(dayFirst ? text : otherWay(text), '2000-01-01', true) ?? undefined;
  };
  const linked = (text: string) => {
    const whole = match(text);
    const ids = whole ? [whole] : text.split(/[,;]/).map((part) => part.trim()).filter(Boolean).map(match);
    const found = [...new Set(ids.filter((id) => id !== undefined))];
    return ids.length && ids.every((id) => id) && found.length <= LIMITS.relation ? found.join(',') : undefined;
  };

  return (value) => {
    if (value === null || value === '' || value === false) return null;
    if (from.type === to.type && (to.type === 'relation' ? from.target === to.target : to.type !== 'choice')) return value;
    const text = written(value);
    if (!text) return undefined;
    switch (to.type) {
      case 'text': case 'longtext': return text.length <= LIMITS[to.type] ? text : undefined;
      case 'number': return typeof value === 'number' ? value : from.type === 'text' || from.type === 'longtext' || from.type === 'choice' ? number(text) : undefined;
      case 'boolean': return yesOrNo(text);
      case 'date': return typeof value === 'string' && from.type !== 'relation' ? day(text) : undefined;
      case 'choice': return to.options?.find((option) => sameText(option, text));
      case 'relation': return linked(text);
    }
  };
}
