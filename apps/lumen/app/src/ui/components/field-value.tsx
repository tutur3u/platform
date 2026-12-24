import { listInLine } from '../../domain/value-lists';
import { birthdayOf, isBirthday } from '../../domain/birthday';
import { misfit } from '../../domain/fields';
import { isRepeat, parseRepeat } from '../../domain/repeat';
import { useI18n } from '../i18n';
import { isChoice } from '../lib/choices';
import { dayOf, momentOf } from '../lib/dates';
import { plainValue } from '../lib/records';
import { valueList } from '../lib/value-list';
import type { Collection, Field, RecordValue, StoredRecord } from '../types';
import { BirthdayText, useBirthdays } from './birthday';
import { ChoiceBadge } from './choice-badge';
import { DateText, useDates } from './date-text';
import { EntryPlaceBody } from './entry/entry-body';
import { Markdown } from './markdown';
import { RelationChips } from './relation-input';
import { RepeatText, useRepeats } from './repeat';
import { ValueChips } from './value-chips';

const isDate = (field: Field, value: RecordValue | undefined) =>
  (field.type === 'date' || field.type === 'text') && (dayOf(value) !== null || momentOf(value) !== null);

/** A stored value as words, for one line of text. Copies, exports and editors keep the stored value. */
export function useValueText() {
  const { t, optionLabel } = useI18n();
  const dates = useDates();
  const birthdays = useBirthdays();
  const repeats = useRepeats();
  return (collection: Collection | undefined, field: Field, value: RecordValue | undefined) => {
    if (misfit(field, value)) return String(value);
    const text = plainValue(field, value, [t('app.yes'), t('app.no')]);
    if (!text) return '';
    if (isBirthday(collection, field) && birthdayOf(value)) return birthdays.full(value);
    if (isRepeat(collection, field) && parseRepeat(value)) return repeats.full(value);
    const list = field.type === 'longtext' || field.type === 'text' ? listInLine(collection?.id, field.key, text) : null;
    if (list) return list;
    return isDate(field, value) ? dates.full(text, 'minutes') : isChoice(field) ? optionLabel(collection, text) : text;
  };
}

/** A stored value as it is read: dates, statuses, long text and yes or no. Nothing for an empty value. */
export function FieldValue({ collection, field, value, streaming, entry, record }: {
  collection?: Collection; field: Field; value: RecordValue | undefined; streaming?: boolean;
  /** The entry this is read in, so its long text can also be drawn. */
  entry?: string;
  /** The record as it is now, so a repeat can say when it is next. */
  record?: StoredRecord;
}) {
  const { fieldLabel } = useI18n();
  const words = useValueText()(collection, field, value);
  // A value from before the field had this type is read as it was written.
  if (!words || misfit(field, value)) return words || null;
  if (field.type === 'relation') return <RelationChips field={field} value={value ?? null} />;
  const list = field.type === 'longtext' || field.type === 'text' ? valueList(collection?.id, field.key, value) : null;
  if (list?.values.length) return <ValueChips list={list} label={collection ? fieldLabel(collection, field) : field.label} field={field.key} record={entry ?? record?.id} />;
  const text = field.type === 'longtext' ? String(value) : words;
  if (field.type === 'longtext') return entry ? <EntryPlaceBody key={entry} entry={entry} collection={collection?.id} field={field.key} text={text} /> : <Markdown text={text} streaming={streaming} record />;
  if (isBirthday(collection, field) && birthdayOf(value)) return <BirthdayText value={String(value)} />;
  if (record && isRepeat(collection, field) && parseRepeat(value)) return <RepeatText value={String(value)} record={record} />;
  if (isDate(field, value)) return <DateText value={String(value)} clock="minutes" />;
  return isChoice(field) ? <ChoiceBadge collection={collection} value={String(value)} /> : text;
}
