import { useState } from 'react';
import { Button } from '@tuturuuu/ui/button';
import { Markdown } from './markdown';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Input } from '@tuturuuu/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { useI18n } from '../i18n';
import type { Collection, Field, RecordValue } from '../types';
import { RelationInput } from './relation-input';
import { WikilinkInput, WikilinkTextarea } from './wikilink-textarea';

const NONE = '__none__';

export function FieldInput({
  id,
  collection,
  field,
  value,
  required,
  onChange,
}: {
  id: string;
  collection: Collection;
  field: Field;
  value: RecordValue;
  required: boolean;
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
      return <LongTextEditor id={id} text={text} required={required} onChange={onChange} />;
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
      // The first field is the record's title, which links point at rather than from.
      if (collection.fields[0]?.key !== field.key) {
        return (
          <WikilinkInput id={id} value={text} required={required} placeholder={t('input.text')} onValueChange={onChange} />
        );
      }
      return <Input id={id} value={text} required={required} placeholder={t('input.text')} onChange={(event) => onChange(event.target.value)} />;
    default:
      return (
        <Input
          id={id}
          type={field.type === 'date' ? 'date' : 'text'}
          inputMode={field.type === 'number' ? 'decimal' : undefined}
          value={text}
          required={required}
          placeholder={field.type === 'number' ? t('input.number') : t('input.text')}
          onChange={(event) => onChange(event.target.value)}
        />
      );
  }
}

function LongTextEditor({ id, text, required, onChange }: {
  id: string; text: string; required: boolean; onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(!text);
  return (
    <div className="space-y-2">
      {text && (
        <Button type="button" variant="outline" size="sm" onClick={() => setEditing((value) => !value)}>
          {t(editing ? 'markdown.preview' : 'markdown.edit')}
        </Button>
      )}
      {editing || !text ? (
        <WikilinkTextarea
          id={id} rows={8} value={text} required={required}
          placeholder={t('input.longtext')} className="min-h-40" onValueChange={onChange}
        />
      ) : (
        <div id={id} className="rounded-lg border bg-card p-3"><Markdown text={text} /></div>
      )}
    </div>
  );
}
