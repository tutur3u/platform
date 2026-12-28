import { Input } from '@tuturuuu/ui/input';
import { useId, useState } from 'react';
import { type Organization, RELATIONSHIPS, STATUSES } from '../../profile/types';
import { useI18n } from '../i18n';
import type { Typing } from '../routes/profile/form';
import { dayFrom } from '../routes/profile/typed';
import { LineRows } from './line-rows';
import { OrganizationRelationship } from './organization-relationship';
import { SavedMark } from './profile-draft';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

/** What only the person can say about an organization: its names, what it is to them, what it is part of, and whether and since when they are in it. */
export type Fact = 'name' | 'relationship' | 'parent' | 'status' | 'dates' | 'other_names';

const NONE = 'none';
const row = 'min-w-0 space-y-1.5';
const head = 'flex min-h-7 items-center justify-between gap-2';

export function OrganizationFact({ fact, typing, wholes, onChange }: { fact: Fact; typing: Typing; wholes: readonly Organization[]; onChange: (key: string, value: string) => void }) {
  const { t } = useI18n();
  const id = useId();
  if (fact === 'dates') return <div className="grid min-w-0 grid-cols-2 gap-3">{(['started', 'ended'] as const).map((key) => <Day key={key} field={key} typing={typing} onChange={onChange} />)}</div>;
  const value = typing.show(fact);
  const label = t(fact === 'name' ? 'profile2.name' : `org.${fact}`);
  return (
    <div className={row}>
      <div className={head}>{fact === 'other_names' ? <span className="font-medium text-sm">{label}</span> : <label htmlFor={id} className="font-medium text-sm">{label}</label>}<SavedMark on={typing.saved(fact)} failed={typing.failed(fact)} /></div>
      {fact === 'name' ? <>
        <Input id={id} value={value} maxLength={200} placeholder={t('hint.organization.name')} aria-invalid={!value.trim() || undefined} aria-describedby={value.trim() ? undefined : `${id}-needed`} onChange={(event) => onChange('name', event.target.value)} />
        {!value.trim() && <p id={`${id}-needed`} role="alert" className="text-destructive text-xs">{t('org.nameNeeded')}</p>}
      </> : fact === 'relationship' ? <OrganizationRelationship id={id} value={RELATIONSHIPS.find((item) => item === value) ?? (value.trim() ? 'other' : 'member')} onChange={(next) => onChange('relationship', next)} /> : fact === 'parent' ? (
        <Select value={wholes.some((item) => item.id === value) ? value : NONE} onValueChange={(next) => onChange('parent', next === NONE ? '' : next)}>
          <SelectTrigger id={id} className="w-full"><SelectValue placeholder={t('org.parentNone')} /></SelectTrigger>
          <SelectContent><SelectItem value={NONE}>{t('org.parentNone')}</SelectItem>{wholes.map((item) => <SelectItem key={item.id} value={item.id}>{item.name || t('records.untitled')}</SelectItem>)}</SelectContent>
        </Select>
      ) : fact === 'status' ? (
        <Select value={value} onValueChange={(next) => onChange('status', next)}>
          <SelectTrigger id={id} className="w-full"><SelectValue placeholder={t('org.hint.status')} /></SelectTrigger>
          <SelectContent>{STATUSES.map((status) => <SelectItem key={status} value={status}>{t(`org.status.${status}`)}</SelectItem>)}</SelectContent>
        </Select>
      ) : <>
        <LineRows id={id} names label={label} value={value} placeholder={t('org.hint.other_names')} describedBy={`${id}-hint`} onChange={(next) => onChange('other_names', next)} />
        <p id={`${id}-hint`} className="text-muted-foreground text-xs">{t('org.otherHint')}</p>
      </>}
    </div>
  );
}

/** A day written as text. It is saved once it is a day, and shown the way it is kept when the field is left. */
function Day({ field, typing, onChange }: { field: 'started' | 'ended'; typing: Typing; onChange: (key: string, value: string) => void }) {
  const { t } = useI18n();
  const id = useId();
  const [text, setText] = useState<string>();
  const wrong = Boolean(text?.trim()) && dayFrom(text!) === null;
  return (
    <div className={row}>
      <div className={head}><label htmlFor={id} className="font-medium text-sm">{t(`org.${field}`)}</label><SavedMark on={typing.saved(field)} failed={typing.failed(field)} /></div>
      <Input id={id} value={text ?? typing.show(field)} inputMode="numeric" autoComplete="off" placeholder={t('org.hint.day')} aria-invalid={wrong || undefined} aria-describedby={wrong ? `${id}-wrong` : undefined}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          const day = next.trim() ? dayFrom(next) : '';
          // A year on its own can still be the start of a longer date, so it waits until the field is left.
          if (day !== null && !/^\d{4}$/.test(next.trim())) onChange(field, day);
        }}
        onBlur={() => { if (wrong || text === undefined) return; if (text.trim()) onChange(field, dayFrom(text)!); setText(undefined); }} />
      {wrong && <p id={`${id}-wrong`} role="alert" className="text-destructive text-xs">{t('org.dayWrong')}</p>}
    </div>
  );
}
