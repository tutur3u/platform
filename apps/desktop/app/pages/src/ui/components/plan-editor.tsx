import { Link2, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { DateInput } from './date-input';
import { Input } from '@tuturuuu/ui/input';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useState } from 'react';
import type { Keep } from '../../chat-changes/added-since';
import type { Plan, PlanDraft } from '../../plans/types';
import { FieldValue, useValueText } from './field-value';
import { useI18n } from '../i18n';
import type { Collection, Field, RecordValue } from '../types';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

/** A select cannot hold an empty value, so "nothing chosen" has its own. */
const NONE = '__none__';

export type PlanAction = { action: 'review'; draft: PlanDraft } | { action: 'apply'; confirmed: true } | { action: 'cancel' } | { action: 'undo'; keep?: Keep };

export function PlanEditor({ plan, collections, busy, act }: {
  plan: Plan;
  collections: Collection[];
  busy: boolean;
  act: (action: PlanAction) => void;
}) {
  const { t, collectionName, fieldLabel, optionLabel } = useI18n();
  const valueText = useValueText();
  const [draft, setDraft] = useState(plan.draft!);
  const [editing, setEditing] = useState(plan.status === 'review');
  const { records, links } = draft;
  const dataset = (id: string) => collections.find((item) => item.id === id);
  const title = (ref: string) => {
    const row = records.find((item) => item.ref === ref);
    if (row) {
      const name = row.data[dataset(row.collectionId)?.fields[0]?.key ?? ''];
      return `${records.indexOf(row) + 1}. ${name ?? t('records.untitled')}`;
    }
    const item = plan.existing?.find((item) => item.ref === ref);
    const group = item && dataset(item.collectionId);
    return item && group ? t('plan.existing', { name: `${collectionName(group)} · ${item.title}` }) : t('chat.removedCollection');
  };
  const remove = (ref: string) => setDraft({
    records: records.filter((item) => item.ref !== ref),
    links: links.filter(({ from, to }) => from !== ref && to !== ref),
  });
  const setValue = (ref: string, key: string, value: RecordValue) => setDraft({
    links, records: records.map((row) => row.ref === ref ? { ...row, data: { ...row.data, [key]: value } } : row),
  });
  const missing = records.some((item) => !dataset(item.collectionId));
  return (
    <form className="grid min-w-0 gap-3" onSubmit={(event) => {
      event.preventDefault();
      if (!busy && !missing && editing) act({ action: 'review', draft });
    }}>
      <div role="status">
        <h4 className="font-semibold">{t(editing ? 'plan.review' : 'plan.ready')}</h4>
        <span className="text-muted-foreground text-xs">{t('plan.counts', { records: records.length, links: links.length })}</span>
      </div>
      <fieldset disabled={busy} className="grid min-w-0 gap-3">
        <div className="grid max-h-[55dvh] min-w-0 gap-3 overflow-y-auto overscroll-contain p-1">
          {records.map((row, index) => {
            const group = dataset(row.collectionId);
            if (!group) return <p key={row.ref} role="alert">{t('error.plan_stale')}</p>;
            return (
              <div key={row.ref} className="grid min-w-0 gap-2 rounded-xl border bg-background p-3">
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <strong className="min-w-0">{index + 1}. {collectionName(group)}</strong>
                  {editing && records.length > 1 && (
                    <Button type="button" size="icon" variant="ghost" className="size-8 shrink-0"
                      aria-label={t('plan.remove', { name: title(row.ref) })} onClick={() => remove(row.ref)}>
                      <X aria-hidden="true" />
                    </Button>
                  )}
                </div>
                {group.fields.map((field, order) => {
                  if (field.type === 'relation') return null;
                  const value = row.data[field.key] ?? null;
                  const label = fieldLabel(group, field);
                  if (!editing) {
                    if (value === null) return null;
                    return (
                      <div key={field.key} className="min-w-0">
                        <span className="text-muted-foreground text-xs">{label}</span>
                        {field.type === 'longtext' ? <FieldValue collection={group} field={field} value={value} /> : <p className="whitespace-pre-wrap">{valueText(group, field, value)}</p>}
                      </div>
                    );
                  }
                  return <PlanField key={field.key} field={field} group={group} label={label} required={!order} value={value}
                    change={(next) => setValue(row.ref, field.key, next)} />;
                })}
              </div>
            );
          })}
          {links.map(({ from, to, label }, index) => {
            const pair = `${title(from)} → ${title(to)}`;
            return (
              <div key={from + to} className="grid min-w-0 gap-1">
                <div className="flex min-w-0 items-center gap-2">
                  <Link2 className="size-4 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1">{pair}</span>
                  {editing && <Button type="button" size="icon" variant="ghost" className="size-8 shrink-0"
                    aria-label={t('plan.remove', { name: pair })}
                    onClick={() => setDraft({ records, links: links.filter((_, i) => i !== index) })}><X aria-hidden="true" /></Button>}
                </div>
                {editing ? <Input aria-label={`${t('plan.label')} · ${pair}`} placeholder={t('plan.label')} value={label} maxLength={60}
                  onChange={(event) => setDraft({ records, links: links.map((item, i) => i === index ? { ...item, label: event.target.value } : item) })} />
                  : label && <p className="text-muted-foreground">{label}</p>}
              </div>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {editing ? <Button type="submit" size="sm" disabled={missing}>{t('plan.check')}</Button> : (
            <>
              <Button type="button" size="sm" disabled={missing} onClick={() => act({ action: 'apply', confirmed: true })}>{t('plan.apply')}</Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)}>{t('plan.edit')}</Button>
            </>
          )}
          <Button type="button" size="sm" variant="ghost" onClick={() => act({ action: 'cancel' })}>{t('plan.discard')}</Button>
        </div>
      </fieldset>
    </form>
  );
}

function PlanField({ field, group, label, required, value, change }: {
  field: Field; group: Collection; label: string; required: boolean; value: RecordValue; change: (value: RecordValue) => void;
}) {
  const { t, optionLabel } = useI18n();
  if (field.type === 'boolean') {
    return (
      <label className="flex min-h-8 items-center gap-2">
        <Checkbox checked={value === true} onCheckedChange={(on) => change(on === true)} />{label}
      </label>
    );
  }
  const input = { required, value: String(value ?? '') };
  const placeholder = t('hint.field', { name: label });
  return (
    <label className="grid min-w-0 gap-1">
      <span className="text-muted-foreground text-xs">{label}</span>
      {field.type === 'choice' ? (
        <Select {...input} onValueChange={(next) => change(next === NONE ? null : next || null)}>
          <SelectTrigger aria-label={label} className="min-w-0"><SelectValue placeholder="—" /></SelectTrigger>
          <SelectContent>
            {!required && <SelectItem value={NONE}>—</SelectItem>}
            {field.options?.filter(Boolean).map((choice) => <SelectItem key={choice} value={choice}>{optionLabel(group, choice)}</SelectItem>)}
          </SelectContent>
        </Select>
      ) : field.type === 'longtext' ? (
        <Textarea {...input} placeholder={placeholder} maxLength={20_000} rows={3} onChange={(event) => change(event.target.value)} />
      ) : field.type === 'number' ? (
        <Input {...input} placeholder={placeholder} type="number" step="any" onChange={(event) => change(event.target.value ? event.target.valueAsNumber : null)} />
      ) : field.type === 'date' ? (
        <DateInput {...input} aria-label={label} onChange={change} />
      ) : (
        <Input {...input} placeholder={placeholder} maxLength={2_000} onChange={(event) => change(event.target.value)} />
      )}
    </label>
  );
}
