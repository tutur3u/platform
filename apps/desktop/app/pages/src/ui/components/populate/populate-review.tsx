import { Badge } from '@tuturuuu/ui/badge';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Label } from '@tuturuuu/ui/label';
import { useId } from 'react';
import { startInLine } from '../../../domain/value-lists';
import { useI18n } from '../../i18n';
import { plainValue } from '../../lib/records';
import type { KeptRecord } from '../../lib/populate/runner';
import type { Collection } from '../../types';
import { useValueText } from '../field-value';
import { usePopulateText } from './use-populate-text';

/** Generated records grouped by dataset, each with a checkbox; all are picked at first. */
export function PopulateReview({
  records,
  picked,
  onPicked,
  collections,
}: {
  records: KeptRecord[];
  picked: boolean[];
  onPicked: (next: boolean[]) => void;
  collections: Map<string, Collection>;
}) {
  const { p, industry } = usePopulateText();
  const { t, collectionName, fieldLabel } = useI18n();
  const id = useId();
  const valueText = useValueText();
  if (!records.length) return <p className="rounded-lg border border-dashed p-4 text-muted-foreground text-sm">{p('populate.reviewEmpty')}</p>;
  const groups = [...new Set(records.map((record) => record.collectionId))];
  const all = picked.every(Boolean) ? true : picked.some(Boolean) ? 'indeterminate' : false;

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex items-center gap-2 text-sm">
        <Checkbox id={id} checked={all} onCheckedChange={(value) => onPicked(records.map(() => value === true))} />
        <Label htmlFor={id}>{p('populate.reviewTitle', { n: records.length })}</Label>
      </div>
      <div className="max-h-[45vh] space-y-4 overflow-y-auto pr-1">
        {groups.map((collectionId) => {
          const collection = collections.get(collectionId);
          const [first, ...rest] = collection?.fields ?? [];
          return (
            <section key={collectionId} className="space-y-2">
              {groups.length > 1 && collection && <h3 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">{collectionName(collection)}</h3>}
              <ul className="space-y-2">
                {records.map((record, index) => record.collectionId !== collectionId ? null : (
                  <li key={index} className="flex gap-3 rounded-lg border p-3">
                    <Checkbox
                      className="mt-0.5"
                      aria-label={record.title || t('records.selectOne')}
                      checked={picked[index]}
                      onCheckedChange={() => onPicked(picked.map((value, position) => (position === index ? !value : value)))}
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <p className="min-w-0 truncate font-medium">{first ? plainValue(first, record.data[first.key]) : record.title}</p>
                        <Badge variant="secondary" className="shrink-0">{p('populate.synthetic')} · {industry(record.industry)}</Badge>
                      </div>
                      {collection && (
                        <dl className="grid gap-x-3 gap-y-0.5 text-sm sm:grid-cols-[max-content_1fr]">
                          {rest
                            .filter((field) => record.data[field.key] !== null && record.data[field.key] !== '' && record.data[field.key] !== undefined)
                            .slice(0, 4)
                            .map((field) => (
                              <div key={field.key} className="contents">
                                <dt className="text-muted-foreground">{fieldLabel(collection, field)}</dt>
                                <dd className="truncate">{field.type === 'longtext' ? startInLine(collection.id, field.key, String(record.data[field.key]), 200) : valueText(collection, field, record.data[field.key])}</dd>
                              </div>
                            ))}
                        </dl>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
