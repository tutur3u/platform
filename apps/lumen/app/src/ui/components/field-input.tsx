import { Checkbox } from '@tuturuuu/ui/checkbox';
import { DateInput } from './date-input';
import { Input } from '@tuturuuu/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { isBirthday } from '../../domain/birthday';
import { isRepeat } from '../../domain/repeat';
import { listField } from '../../domain/value-lists';
import { useI18n } from '../i18n';
import type { Collection, Field, RecordValue } from '../types';
import { BirthdayInput } from './birthday';
import { EntryEditor } from './entry/entry-editor';
import { ListInput } from './list-input';
import { RelationInput } from './relation-input';
import { RepeatInput } from './repeat';
import { WikilinkInput } from './wikilink-textarea';

const NONE = '__none__';

export function FieldInput({
  id,
  collection,
  field,
  value,
  required,
  entry,
  day,
  onChange,
}: {
  id: string;
  collection: Collection;
  field: Field;
  value: RecordValue;
  required: boolean;
  /** The record this belongs to, once it has one. */
  entry?: string;
  /** The record's own day, for a repeat that names none. */
  day?: string;
  onChange: (value: RecordValue) => void;
}) {
  const { t, optionLabel, fieldLabel } = useI18n();
  const text = value === null ? '' : String(value);
  switch (field.type) {
    case 'boolean':
      return (
        <Checkbox
          id={id}
          aria-label={fieldLabel(collection, field)}
          checked={value === true}
          onCheckedChange={(checked) => onChange(checked === true)}
        />
      );
    case 'longtext':
      if (listField(collection.id, field.key)) return <ListInput id={id} collection={collection} field={field} text={text} entry={entry} onChange={onChange} />;
      return <EntryEditor id={id} label={fieldLabel(collection, field)} entry={entry} collection={collection.id} text={text} required={required} onChange={onChange} />;
    case 'relation':
      return <RelationInput id={id} field={field} value={value} onChange={onChange} />;
    case 'choice':
      return (
        <Select value={text || NONE} onValueChange={(next) => onChange(next === NONE ? null : next)}>
          <SelectTrigger id={id} className="w-full">
            <SelectValue placeholder={t('input.choice')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>{t('input.choice')}</SelectItem>
            {field.options?.map((option) => (
              <SelectItem key={option} value={option}>
                {optionLabel(collection, option)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    case 'text':
      if (isBirthday(collection, field)) return <BirthdayInput id={id} value={text} onChange={onChange} />;
      if (isRepeat(collection, field)) return <RepeatInput id={id} value={text} day={day} onChange={onChange} />;
      // The first field is the record's title, which links point at rather than from.
      if (collection.fields[0]?.key !== field.key) {
        return (
          <WikilinkInput id={id} value={text} required={required} placeholder={t('input.text')} onValueChange={onChange} />
        );
      }
      return <Input id={id} value={text} required={required} placeholder={t('input.text')} onChange={(event) => onChange(event.target.value)} />;
    case 'date':
      return <DateInput id={id} value={text} required={required} onChange={onChange} />;
    default:
      return (
        <Input
          id={id}
          inputMode={field.type === 'number' ? 'decimal' : undefined}
          value={text}
          required={required}
          placeholder={field.type === 'number' ? t('input.number') : t('input.text')}
          onChange={(event) => onChange(event.target.value)}
        />
      );
  }
}
