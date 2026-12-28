import { Checkbox } from '@tuturuuu/ui/checkbox';
import { DateInput } from './date-input';
import { Input } from '@tuturuuu/ui/input';
import { isBirthday } from '../../domain/birthday';
import { misfit } from '../../domain/fields';
import { isRepeat } from '../../domain/repeat';
import { listField } from '../../domain/value-lists';
import { useI18n } from '../i18n';
import type { Collection, Field, RecordValue } from '../types';
import { BirthdayInput } from './birthday';
import { ChoiceInput } from './choice-input';
import { EntryEditor } from './entry/entry-editor';
import { ListInput } from './list-input';
import { RelationInput } from './relation-input';
import { RepeatInput } from './repeat';
import { WikilinkInput } from './wikilink-textarea';

type Props = {
  id: string;
  collection: Collection;
  field: Field;
  value: RecordValue;
  required: boolean;
  /** The record this belongs to, once it has one. */
  entry?: string;
  /** The record's own day, for a repeat that names none. */
  day?: string;
  /** Opens the list to choose from at once. */
  start?: boolean;
  onChange: (value: RecordValue) => void;
  /** A choice was made, or its list was left without one. */
  onDone?: () => void;
};

/** The input for a field. A text input shows whatever stands there, and below any other one it is said when the value has no place in it. */
export function FieldInput(props: Props) {
  const { t } = useI18n();
  const { field, value } = props;
  if (field.type === 'text' || field.type === 'longtext' || field.type === 'number' || !misfit(field, value)) return <OwnInput {...props} />;
  return <div className="min-w-0 space-y-1"><OwnInput {...props} value={null} /><p className="text-muted-foreground text-sm wrap-anywhere">{t('records.misfit', { value: String(value) })}</p></div>;
}

function OwnInput({ id, collection, field, value, required, entry, day, start, onChange, onDone }: Props) {
  const { t, fieldLabel } = useI18n();
  const text = value === null ? '' : String(value);
  switch (field.type) {
    case 'boolean':
      return (
        <Checkbox
          id={id}
          aria-label={fieldLabel(collection, field)}
          checked={value === true}
          onCheckedChange={(checked) => { onChange(checked === true); onDone?.(); }}
        />
      );
    case 'longtext':
      if (listField(collection.id, field.key)) return <ListInput id={id} collection={collection} field={field} text={text} entry={entry} onChange={onChange} />;
      return <EntryEditor id={id} label={fieldLabel(collection, field)} entry={entry} collection={collection.id} text={text} required={required} onChange={onChange} />;
    case 'relation':
      return <RelationInput id={id} field={field} value={value} onChange={onChange} />;
    case 'choice':
      return <ChoiceInput id={id} collection={collection} field={field} value={text} start={start} onChange={onChange} onDone={onDone} />;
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
