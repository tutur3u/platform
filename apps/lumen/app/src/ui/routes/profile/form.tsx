import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { cn } from '@tuturuuu/utils/format';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { RecordData } from '../../../domain/fields';
import { type Draft, fillFields, type FillField, type FillKind, type Organization, ORGANIZATION_FILL } from '../../../profile/types';
import { LineRows } from '../../components/line-rows';
import { type Fact, OrganizationFact } from '../../components/organization-facts';
import { ProfileDraft, ProfileFieldNote, ProfileFillButton, ProfileUndo, SavedMark } from '../../components/profile-draft';
import { ProfileFillBar } from '../../components/profile-fill';
import { SuggestedLines } from '../../components/suggested-lines';
import { LinkedList, LinkedText } from '../../components/linked-list';
import { api } from '../../api';
import { useI18n } from '../../i18n';
import { dropsLines, newLines } from '../../lib/line-rows';
import { outlives, profileQuery, useMindChanged } from '../../mind-api';
import { organizationsQuery } from './organization-api';
import { type ProfileFillActions, useProfileFill } from './fill-api';
import { settle, shown, type, type Typed, unsaved, updated, without } from './typed';

/** Text typed into one saved record. `keep` puts what was saved into what the page has read already. */
interface Saving { address: string; keep: (client: QueryClient, change: (data: RecordData) => RecordData) => void }

/** What is typed is saved a moment after typing stops, so nothing here needs a Save button. */
function useTyping({ address, keep }: Saving, data: RecordData) {
  const { errorMessage } = useI18n();
  const changed = useMindChanged();
  const client = useQueryClient();
  const action = useMutation({
    mutationFn: ({ body, leaving }: { body: Record<string, string>; /** Sent while the page goes away, so it has to outlive it. */ leaving?: boolean }) =>
      api<unknown>(address, { method: 'PUT', body, keepalive: leaving && outlives(body) }),
    onError: (error) => toast.error(errorMessage(error)), onSettled: changed,
  });
  const [typed, setTyped] = useState<Typed>({});
  /** The fields that were saved last, which say so. */
  const [kept, setKept] = useState<readonly string[]>([]);
  const waiting = unsaved(typed, data);
  const dirty = Object.keys(waiting).length > 0;
  const body = JSON.stringify(waiting);
  const now = useRef({ typed, data, waiting, dirty });
  now.current = { typed, data, waiting, dirty };
  const keepIt = useRef(keep);
  keepIt.current = keep;
  const { mutate, mutateAsync, isPending, isError } = action;
  const send = useCallback(async (sent: Record<string, string>) => {
    const seen = now.current.data;
    await mutateAsync({ body: sent });
    keepIt.current(client, (was) => updated(was, seen, sent));
    // The page hears of new data a moment later. Letting go of the typed text before that would show the old one in between.
    await new Promise((done) => setTimeout(done));
    setTyped((before) => settle(before, sent));
    setKept(Object.keys(sent));
  }, [client, mutateAsync]);
  useEffect(() => {
    if (!dirty || isPending || isError) return;
    const timer = setTimeout(() => void send(JSON.parse(body)).catch(() => { /* The action says what went wrong. */ }), 900);
    return () => clearTimeout(timer);
  }, [send, isPending, isError, dirty, body]);
  // Leaving within that moment still saves what was typed. After a failed save it is tried once more.
  const last = useRef<() => void>(undefined);
  last.current = dirty ? () => mutate({ body: waiting, leaving: true }) : undefined;
  useEffect(() => {
    // A switch to another project loads a new page, which no unmount announces.
    const hide = () => last.current?.();
    window.addEventListener('pagehide', hide);
    return () => { window.removeEventListener('pagehide', hide); hide(); };
  }, []);
  return {
    failed: (key: string) => isError && key in waiting,
    /** Whether this field was the last to be saved, and nothing was typed into it since. */
    saved: (key: string) => kept.includes(key) && !(key in waiting),
    show: (key: string) => shown(typed, data, key),
    change: (key: string, value: string) => { if (isError) action.reset(); setTyped((before) => type(before, now.current.data, key, value)); },
    saveNow: useCallback(async () => { if (now.current.dirty) await send(now.current.waiting); }, [send]),
    current: useCallback((key: string) => shown(now.current.typed, now.current.data, key), []),
    /** Lets go of what was typed, because the server saved something else there. */
    replace: useCallback((keys: readonly string[]) => { setTyped((before) => without(before, keys)); setKept(keys); }, []),
  };
}
export type Typing = ReturnType<typeof useTyping>;

/** The person's own profile, with drafts from their records beside each field. */
export function MyProfileForm({ data }: { data: RecordData }) {
  const typing = useTyping({ address: '/api/mind/profile/me', keep: (client, change) => client.setQueryData(profileQuery.queryKey, (was) => was && { ...was, me: change(was.me) }) }, data);
  const fill = useProfileFill({ saved: typing.saveNow, current: typing.current, replace: typing.replace });
  return <Fields kind="me" typing={typing} fill={fill} />;
}

/** One organization. Fields that say nothing yet wait under "Add details". */
export function OrganizationForm({ organization: { id, data }, wholes }: { organization: Organization; /** What it can be part of. */ wholes: readonly Organization[] }) {
  const typing = useTyping({ address: `/api/profile/organizations/${id}`, keep: (client, change) => client.setQueryData(organizationsQuery.queryKey, (was) => was && { ...was, organizations: was.organizations.map((item) => item.id === id ? { ...item, data: change(item.data) } : item) }) }, data);
  const fill = useProfileFill({ organization: id, saved: typing.saveNow, current: typing.current, replace: typing.replace });
  return <Fields kind="organization" typing={typing} fill={fill} wholes={wholes} />;
}

function useLabels(kind: FillKind) {
  const { t } = useI18n();
  return {
    label: (key: FillField) => t(key === 'my_role' || key === 'projects' ? `org.${key}` : kind === 'me' ? `profile2.${key}`
      : key === 'role' ? 'profile2.orgRole' : key === 'preferences' ? 'org.preferences' : key === 'people' ? 'org.people' : `profile2.${key}`),
    hint: (key: FillField) => t(key === 'my_role' || key === 'projects' ? `org.hint.${key}` : `hint.${kind}.${key}`),
  };
}

const FACTS: readonly Fact[] = ['name', 'relationship', 'parent', 'status', 'dates', 'other_names'];
const isFact = (key: FillField | Fact, kind: FillKind): key is Fact => kind === 'organization' && FACTS.some((fact) => fact === key);
const ORGANIZATION: readonly (FillField | Fact)[] = ['name', 'my_role', 'relationship', 'parent', 'status', 'dates', 'other_names', ...ORGANIZATION_FILL.filter((key) => key !== 'my_role')];
/** What an organization always shows, also when it is empty. */
const FIRST: readonly (FillField | Fact)[] = ['name', 'my_role', 'status'];

function Fields({ kind, typing, fill, wholes = [] }: { kind: FillKind; typing: Typing; fill: ProfileFillActions; wholes?: readonly Organization[] }) {
  const { t } = useI18n();
  const id = useId();
  const { label, hint } = useLabels(kind);
  const root = useRef<HTMLDivElement>(null);
  /** Fields that stay in view although they are empty, because the person opened or emptied them. */
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const goTo = useRef<string>(undefined);
  useLayoutEffect(() => {
    if (!goTo.current) return;
    const field = root.current?.querySelector(`[data-field="${goTo.current}"]`);
    goTo.current = undefined;
    field?.querySelector<HTMLElement>('textarea,input,[role="combobox"],[data-add]')?.focus();
  });
  const open = (key: string) => setOpened((before) => before.has(key) ? before : new Set([...before, key]));
  const change = (field: FillField | Fact) => (key: string, next: string) => { if (!next.trim()) open(field); typing.change(key, next); };
  const draftOf = (key: string) => fill.state?.drafts.find(({ field }) => field === key);
  const outcomeOf = (key: string) => fill.state?.outcomes.find(({ field }) => field === key);
  const little = (key: string) => ['little', 'none', 'same'].includes(outcomeOf(key)?.reason ?? '');
  /** Why nothing was found is said once for all empty fields, and choosing a model beside the button that fills them. */
  const quiet = (key: string) => little(key) || outcomeOf(key)?.reason === 'model';
  const says = (key: FillField | Fact) => key === 'dates' ? Boolean(typing.show('started') || typing.show('ended')) : Boolean(typing.show(key).trim());
  const visible = (key: FillField | Fact) => kind === 'me' || FIRST.includes(key) || says(key) || opened.has(key) || Boolean(draftOf(key)) || Boolean(outcomeOf(key) && !quiet(key));
  const name = (key: FillField | Fact) => isFact(key, kind) ? t(key === 'name' ? 'profile2.name' : `org.${key}`) : label(key as FillField);
  const all = kind === 'me' ? fillFields('me') : ORGANIZATION.filter((key) => key !== 'parent' || wholes.length > 0);
  const waiting = all.filter((key) => !visible(key));
  const silent = waiting.filter(little);
  return (
    <div ref={root} className={kind === 'me' ? '@container space-y-5 rounded-xl border bg-card p-4 sm:p-6' : '@container space-y-5'}>
      <ProfileFillBar fill={fill} label={label} />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-6 gap-y-5 @3xl:grid-cols-2">
        {all.filter(visible).map((key) => isFact(key, kind) ? <div key={key} data-field={key} className="min-w-0"><OrganizationFact fact={key} typing={typing} wholes={wholes} onChange={change(key)} /></div>
          : <TextField key={key} id={`${id}-${key}`} field={key as FillField} kind={kind} label={label(key as FillField)} hint={hint(key as FillField)} draft={draftOf(key)} typing={typing} fill={fill} onChange={(next) => change(key)(key, next)} />)}
      </div>
      {waiting.length > 0 && <section aria-labelledby={`${id}-more`} className="space-y-2 border-t pt-4">
        <h4 id={`${id}-more`} className="font-medium text-sm">{t('org.details')}</h4>
        <div className="flex flex-wrap gap-1.5">{waiting.map((key) => <Button key={key} type="button" size="sm" variant="outline" className="h-8 border-dashed" onClick={() => { goTo.current = key; open(key); }}><Plus aria-hidden="true" />{name(key)}</Button>)}</div>
        {silent.length > 0 && <p role="status" className="text-muted-foreground text-xs">{t('org.little', { fields: silent.map(name).join(', ') })}</p>}
      </section>}
    </div>
  );
}

/** One field that Fill can write too: a line, a text, a list with a row for each line, or a list of names. */
function TextField({ id, field, kind, label, hint, draft, typing, fill, onChange }: {
  id: string; field: FillField; kind: FillKind; label: string; hint: string; draft?: Draft; typing: Typing; fill: ProfileFillActions; onChange: (next: string) => void;
}) {
  const { t } = useI18n();
  const value = typing.show(field);
  const shared = { id, value, label, placeholder: hint, disabled: fill.saving, onChange, place: { record: fill.record, field } };
  const names = field === 'people' || field === 'projects';
  const rows = field === 'goals' || field === 'focus' || (field === 'role' && kind === 'organization');
  const list = names || rows;
  const lines = draft && list ? newLines(value, draft.text).length > 0 : false;
  // With every line taken there is nothing left to say, unless the draft leaves out some of the list.
  const whole = draft && !lines && (!list || dropsLines(value, draft.text));
  return (
    <div data-field={field} className={cn('min-w-0 space-y-1.5', whole && '@3xl:col-span-2')}>
      <div className="flex min-h-7 items-center justify-between gap-2">
        {list ? <span id={`${id}-label`} className="font-medium text-sm">{label}</span> : <label htmlFor={id} className="font-medium text-sm">{label}</label>}
        <span className="flex shrink-0 items-center gap-1"><SavedMark on={typing.saved(field)} failed={typing.failed(field)} /><ProfileUndo field={field} label={label} fill={fill} /><ProfileFillButton field={field} label={label} fill={fill} /></span>
      </div>
      <div className={whole ? 'grid grid-cols-[minmax(0,1fr)] items-start gap-x-6 gap-y-3 @3xl:grid-cols-2' : 'space-y-2'}>
        {field === 'name' ? <Input id={id} value={value} placeholder={hint} readOnly={fill.saving} onChange={(event) => onChange(event.target.value)} />
          : names ? <LinkedList {...shared} what={field} /> : rows ? <LineRows {...shared} />
            : <LinkedText {...shared} short={field === 'my_role' || field === 'role'} />}
        {draft && lines && <SuggestedLines draft={draft} label={label} current={value} fill={fill} onChange={onChange} />}
        {whole && <ProfileDraft draft={draft} label={label} filled={Boolean(value.trim()) && !(field === 'name' && value.trim() === 'Me')} fill={fill} />}
      </div>
      {field === 'goals' && <p className="text-muted-foreground text-xs">{t('profile2.goalsHint')}</p>}
      {!draft && <ProfileFieldNote field={field} fill={fill} />}
    </div>
  );
}
