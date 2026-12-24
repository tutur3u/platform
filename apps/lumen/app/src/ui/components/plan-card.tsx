import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ArrowRight, Check, ListChecks, Sparkles, TriangleAlert, Undo2 } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { type ReactNode, useId, useState } from 'react';
import type { Keep } from '../../chat-changes/added-since';
import { type RecordData, type RecordValue, relationIds } from '../../domain/fields';
import { chosen, NEW, needs, type PlanStep, type PlanView } from '../../plan-card/types';
import { ApiError } from '../api';
import type { PlanAction } from '../chat-changes-api';
import { useI18n } from '../i18n';
import { counted } from '../lib/counted';
import { isEmpty } from '../lib/record-values';
import { groupBy } from '../lib/older-browsers';
import { collectionsQuery } from '../queries';
import { useValueText } from './field-value';
import { SetupLeft, SetupSteps, useSetupWords } from './setup-steps';
import { addedIn, UndoKept } from './undo-kept';
import './plan-card.css';

type Edit = Extract<PlanStep, { do: 'edit' }>;
const isEdit = (step: PlanStep): step is Edit => step.do === 'edit';
/** Lumen's own part of another step. It stands under that one and has no box of its own. */
const partOf = (step: PlanStep) => isEdit(step) ? step.with : undefined;

/** The one line that names the card. */
export function usePlanTitle() {
  const { t } = useI18n();
  return (plan: PlanView) => {
    const count = plan.steps.filter((step) => !partOf(step)).length + (plan.setup?.steps.length ?? 0);
    return t(counted(plan.status === 'accepted' ? 'planCard.saved' : plan.status === 'undone' ? 'planCard.undone' : plan.status === 'skipped' ? 'planCard.skipped' : 'planCard.ask', count), { n: count });
  };
}

/** The parts of a step as they are read. */
function usePlanWords(plan: PlanView) {
  const { t, fieldLabel, collectionName } = useI18n();
  const valueText = useValueText();
  const collections = useQuery(collectionsQuery).data;
  const collection = (id: string | undefined) => collections?.find((entry) => entry.id === id);
  const titled = (ref: string): string => {
    if (!ref.startsWith(NEW)) return plan.records[ref] ? plan.records[ref].title || t('records.untitled') : t('planCard.gone');
    const added = plan.steps.find((step) => step.id === ref.slice(NEW.length));
    return added?.do === 'add' ? titleOf(added.collectionId, added.data) : t('planCard.gone');
  };
  const titleOf = (dataset: string, data: RecordData) => String(data[plan.fields[dataset]?.[0]?.key ?? ''] ?? '') || t('records.untitled');
  const field = (dataset: string | undefined, key: string) => {
    const [entry, known] = [plan.fields[dataset ?? '']?.find((each) => each.key === key), collection(dataset)];
    return entry && known ? fieldLabel(known, entry) : entry?.label ?? key;
  };
  const value = (dataset: string | undefined, key: string, content: RecordValue) => {
    if (isEmpty(content)) return '';
    const entry = plan.fields[dataset ?? '']?.find((each) => each.key === key);
    if (!entry) return String(content);
    return entry.type === 'relation' ? relationIds(content).map(titled).join(', ') : valueText(collection(dataset), entry, content);
  };
  const datasetOf = (ref: string) => { const added = plan.steps.find((step) => ref === `${NEW}${step.id}`); return added?.do === 'add' ? added.collectionId : plan.records[ref]?.collectionId; };
  const dataset = (id: string | undefined) => { const found = collection(id); return found ? collectionName(found) : ''; };
  /** One step in one line, for a label that is read out. */
  const said = (step: PlanStep): string => {
    if (step.do === 'edit') return `${titled(step.recordId)}, ${field(datasetOf(step.recordId), step.field)}: ${value(datasetOf(step.recordId), step.field, step.after) || t('chatChange.empty')}`;
    if (step.do === 'add') return t('chatChange.add', { dataset: dataset(step.collectionId), title: titleOf(step.collectionId, step.data) });
    return t(step.do === 'connect' ? 'chatChange.connect' : 'planCard.disconnect', { a: titled(step.from), b: titled(step.to) });
  };
  return { titled, titleOf, field, value, datasetOf, dataset, said };
}
type Words = ReturnType<typeof usePlanWords>;

function Line({ step, words, saved }: { step: PlanStep; words: Words; saved: boolean }) {
  const { t } = useI18n();
  if (step.do === 'edit') {
    const dataset = words.datasetOf(step.recordId);
    const before = words.value(dataset, step.field, step.before);
    return (
      <p className="plan-line">
        <span className="change-label">{words.field(dataset, step.field)}</span>
        {before && <><span className="sr-only">{t('chatChange.before')}</span><span className="change-old">{before}</span><ArrowRight aria-hidden="true" /><span className="sr-only">{t('chatChange.after')}</span></>}
        <span>{words.value(dataset, step.field, step.after) || t('chatChange.empty')}</span>
      </p>
    );
  }
  if (step.do === 'add') {
    const [title, ...rest] = Object.entries(step.data).filter(([, content]) => !isEmpty(content)).map(([key, content]) => ({ key, content }))
      .toSorted((a, b) => Number(words.value(step.collectionId, b.key, b.content) === words.titleOf(step.collectionId, step.data)) - Number(words.value(step.collectionId, a.key, a.content) === words.titleOf(step.collectionId, step.data)));
    return (
      <>
        <p className="plan-line"><span>{t(saved ? 'chatChange.added' : 'chatChange.add', { dataset: words.dataset(step.collectionId), title: words.titleOf(step.collectionId, step.data) })}</span></p>
        {title && rest.map(({ key, content }) => <p key={key} className="plan-line change-small"><span>{words.field(step.collectionId, key)}: {words.value(step.collectionId, key, content)}</span></p>)}
      </>
    );
  }
  const names = { a: words.titled(step.from), b: words.titled(step.to) };
  return <p className="plan-line"><span>{t(step.do === 'connect' ? saved ? 'chatChange.connected' : 'chatChange.connect' : saved ? 'planCard.disconnected' : 'planCard.disconnect', names)}</span>{step.label && <span className="change-label">{step.label}</span>}</p>;
}

/** Where a value was taken from, with a way to look at it. Without a field it stands somewhere in that record or file. */
function From({ source, words, plan }: { source: { recordId: string; field?: string }; words: Words; plan: PlanView }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const record = plan.records[source.recordId];
  const name = words.titled(source.recordId);
  const said = source.field ? t('planCard.from', { name, field: words.field(record?.collectionId, source.field) }) : t('planCard.fromRecord', { name });
  return record ? <button type="button" className="plan-from" onClick={() => void navigate({ to: '/c/$collectionId', params: { collectionId: record.collectionId }, search: { record: record.id } })}>{said}</button> : <span>{said}</span>;
}

/** What a person has to know about a step before they save it. */
function Notes({ step, plan, words, waits, late, saved }: { step: PlanStep; plan: PlanView; words: Words; waits?: string; late: boolean; saved: boolean }) {
  const { t } = useI18n();
  const sources = step.do === 'edit' ? step.source ? [step.source] : [] : step.do === 'add' ? Object.values(step.sources ?? {}) : [];
  // A record that is gone or that this chat may not read any more is not named.
  const places = (step.origin ?? []).filter((id) => id !== null && plan.records[id]);
  const unknown = step.of === 'answer' && (step.origin ? places.length < step.origin.length : sources.length > 0);
  const suggested = step.of === 'answer' && !step.origin && !sources.length;
  const read = (plan.read?.records ?? []).filter((id) => plan.records[id]).map(words.titled).join(', ');
  const lines: ReactNode[] = [
    suggested && <Badge key="answer" variant="outline" className="plan-suggested"><Sparkles aria-hidden="true" />{t(saved ? 'planCard.suggestedSaved' : 'planCard.suggested')}</Badge>,
    ...sources.map((source) => <From key={`${source.recordId} ${source.field}`} source={source} words={words} plan={plan} />),
    ...places.map((id) => <From key={id} source={{ recordId: id! }} words={words} plan={plan} />),
    unknown && <span key="unknown">{t('planCard.answer')}</span>,
    (suggested || unknown) && read && <span key="had">{plan.read?.more ? t('planCard.itReadMore', { names: read, n: plan.read.more }) : t('planCard.itRead', { names: read })}</span>,
    step.of === 'message' && <span key="message">{t('planCard.earlier')}</span>,
    step.read && <span key="read">{t('planCard.read')}</span>,
    step.unsure && <span key="unsure" className="plan-warn">{t('planCard.unsure')}</span>,
    isEdit(step) && ['done', 'status'].includes(step.field) && plan.repeats.includes(step.recordId) && <span key="repeats">{t('chatChange.repeats')}</span>,
    late && <span key="late" className="plan-warn">{t('planCard.late')}</span>,
    !late && waits && <span key="waits">{t('planCard.waits', { what: waits })}</span>,
  ].filter(Boolean);
  return lines.length ? <div className="plan-notes change-small">{lines}</div> : null;
}

/** All steps for one message: what each changes, a box for each and one Save for the chosen ones. */
export function PlanCard({ plan, busy, error, onAct }: { plan: PlanView; busy: boolean; error: unknown; onAct: (action: PlanAction, steps?: string[], keep?: Keep) => void }) {
  const { t, errorMessage } = useI18n();
  const id = useId();
  const words = usePlanWords(plan);
  const title = usePlanTitle()(plan);
  const setupWords = useSetupWords(plan.setup?.names);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const main = plan.steps.filter((step) => !partOf(step));
  const parts = (step: PlanStep) => plan.steps.filter((each): each is Edit => partOf(each) === step.id);
  const isLate = (step: PlanStep) => [step, ...parts(step)].some((each) => plan.late.includes(each.id));
  const wanted = new Set(main.filter((step) => !isLate(step) && (picked[step.id] ?? !step.unsure)).map((step) => step.id));
  const going = new Set(chosen(plan.steps, wanted).map((step) => step.id));
  const datasets = plan.setup?.steps.filter((step) => !plan.setup!.late.includes(step.id) && (picked[step.id] ?? !(step.unsure || plan.setup!.takes.includes(step.id)))).map((step) => step.id) ?? [];
  const chosenSteps = [...main.filter((step) => going.has(step.id)).map((step) => step.id), ...datasets];
  const count = chosenSteps.length;
  const open = plan.status === 'open';
  const added = addedIn(error);
  const problem = added ? plan.status === 'accepted' && <UndoKept entries={added} others={main.length + (plan.setup?.steps.length ?? 0) > added.length} busy={busy} onKeep={(keep) => onAct('undo', undefined, keep)} /> : Boolean(error) && <p role="alert" className="change-problem">{error instanceof ApiError && error.code === 'learning_stale' ? t('chatChange.changed') : error instanceof ApiError && error.code === 'plan_changed' && error.detail ? t('planCard.changedOne', { name: error.detail }) : errorMessage(error)}</p>;

  if (plan.status === 'skipped' || plan.status === 'undone') {
    return (
      <div className="change-card" data-state="past" tabIndex={-1} data-change-item={plan.id}>
        <div className="change-row"><Undo2 aria-hidden="true" /><div className="change-text change-small"><p>{plan.kept?.length ? t('undoKept.partly') : title}</p>{Boolean(plan.kept?.length) && <p>{t('undoKept.stays', { names: plan.kept!.map((entry) => entry.title || t('records.untitled')).join(', ') })}</p>}</div></div>
        {plan.status === 'skipped' && <div className="change-buttons"><Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => onAct('show')}>{t('chatChange.show')}</Button></div>}
        {problem}
      </div>
    );
  }
  // What happens to one record stands together, in the order in which its first step came.
  const groups = [...groupBy(main, (step) => isEdit(step) ? step.recordId : step.id)];
  return (
    <div className="change-card plan-card" data-state={open ? 'open' : 'saved'} tabIndex={-1} data-change-item={plan.id} role="group" aria-labelledby={id}>
      <div className="change-row">{open ? <ListChecks aria-hidden="true" /> : <Check aria-hidden="true" />}<p id={id} className="change-ask">{title}</p></div>
      <ul className="plan-steps">
        {plan.setup && <SetupSteps setup={plan.setup} words={setupWords} open={open} busy={busy} chosen={datasets} onPick={(step, on) => setPicked((now) => ({ ...now, [step]: on }))} />}
        {groups.map(([key, steps]) => {
          const [first] = steps;
          return (
            <li key={key} className="plan-group">
              {first && isEdit(first) && <p className="plan-line"><strong>{words.titled(first.recordId)}</strong><span className="change-label">{words.dataset(words.datasetOf(first.recordId))}</span></p>}
              {steps.map((step) => {
                const missing = needs(step).find((each) => !going.has(each));
                const need = missing && plan.steps.find((each) => each.id === missing);
                const [late, box] = [open && isLate(step), `${id}-${step.id}`];
                const text = (
                  <div className="change-text">
                    <Line step={step} words={words} saved={!open} />
                    {parts(step).map((part) => <div key={part.id} className="plan-part"><Line step={part} words={words} saved={!open} /></div>)}
                    <Notes step={open ? step : { ...step, unsure: undefined, read: undefined }} plan={plan} words={words} late={late} saved={!open} waits={open && need ? words.said(need) : undefined} />
                  </div>
                );
                return open
                  ? <div key={step.id} className="plan-step" data-late={late || undefined}><Checkbox id={box} aria-label={words.said(step)} checked={going.has(step.id)} disabled={busy || late || Boolean(missing)} onCheckedChange={(on) => setPicked((now) => ({ ...now, [step.id]: on === true }))} />{text}</div>
                  : <div key={step.id} className="plan-step">{text}</div>;
              })}
            </li>
          );
        })}
      </ul>
      {plan.left.length + (plan.setup?.left.length ?? 0) > 0 && (
        <div className="plan-left change-small">
          <p><TriangleAlert aria-hidden="true" />{t('planCard.left')}</p>
          <ul>{plan.setup?.left.map((each) => <SetupLeft key={`${each.reason} ${each.collectionId} ${each.label}`} left={each} words={setupWords} />)}{plan.left.map(({ reason, recordId, field }) => <li key={`${reason} ${recordId} ${field}`}>{recordId && words.datasetOf(recordId) && <strong>{[words.titled(recordId), ...(field ? [words.field(words.datasetOf(recordId), field)] : [])].join(', ')}: </strong>}{t(`planCard.left.${reason}`)}</li>)}</ul>
        </div>
      )}
      <div className="change-buttons">
        {open ? <>
          <Button type="button" size="sm" disabled={busy || count === 0} onClick={() => onAct('apply', chosenSteps)}>{count ? t(counted('planCard.save', count), { n: count }) : t('planCard.saveNone')}</Button>
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => onAct('skip')}>{t('chatChange.later')}</Button>
        </> : <Button type="button" size="sm" variant="ghost" disabled={busy} aria-label={t('chatChange.undoLabel', { what: title })} onClick={() => onAct('undo')}><Undo2 aria-hidden="true" />{t('planCard.undo')}</Button>}
      </div>
      {problem}
    </div>
  );
}
