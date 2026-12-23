import { ChevronDown, CircleHelp, Info, Lightbulb } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { type ReactNode, useId, useState } from 'react';
import { type Advice, type Fact, INSIGHTS_SHOWN, NEXT } from '../../guidance/types';
import { useGuidance } from '../guidance-api';
import { useI18n } from '../i18n';
import { useModelName } from '../model-choice-api';
import { readPreference, writePreference } from '../preferences';
import type { Collection, LinkedRecord, StoredRecord } from '../types';
import { AdviceOrigin, AdviceRow, SuggestButton } from './record-advice';
import { FactRow } from './record-guidance-row';
import { InsightRow, useShown } from './record-insights';

const FIRST = 3;
const FOLDED = 'lumen.guidanceFolded';

/** What to do next with this record, what is worth knowing and what to ask. One line when there is nothing. */
export function RecordGuidance({ record, collection, title, onOpen, onEdit }: {
  record: StoredRecord; collection: Collection; title: string;
  onOpen: (target: LinkedRecord) => void;
  /** Opens a field of this record for writing. */
  onEdit: (field: string, value?: string) => void;
}) {
  const { t, errorMessage } = useI18n();
  const id = useId();
  const guidance = useGuidance(record.id);
  const nameOf = useModelName(guidance.query.data?.ai?.result);
  const [folded, setFolded] = useState(() => readPreference(FOLDED) === 'true');
  const [shown, setShown] = useState<'know' | 'questions'>();
  const [all, setAll] = useState(false);
  const { data, error } = guidance.query;
  // Known from the last time, they show at once. What comes later waits in the line of the title, so that the record does not move.
  const [known] = useState(Boolean(data));
  const insights = useShown(data, guidance.answers, !known);
  if (error) return <p role="alert" className="text-destructive text-sm">{errorMessage(error)}</p>;
  if (!data) return <Skeleton aria-hidden="true" className="h-9 w-full rounded-lg" />;
  const isNext = (fact: Fact) => NEXT.some((kind) => kind === fact.kind);
  const next = data.facts.filter(isNext);
  const know = data.facts.filter((fact) => !isNext(fact));
  // Work that is not close yet waits behind two lines, so the record itself stays near.
  const usual = Math.min(FIRST, Math.max(2, next.filter((fact) => fact.kind !== 'open').length));
  // With insights above them there are fewer lines, so that all of it stays short.
  const first = Math.max(1, usual - Math.min(FIRST, insights.shown.length));
  const row = (fact: Fact) => <FactRow key={fact.key} {...{ fact, record, collection, title, guidance, onOpen, onEdit }} />;
  const { ai } = data;
  const result = ai?.result;
  const advice = (section: Advice['section']) => result?.items.filter((item) => item.section === section) ?? [];
  const [nextAdvice, knowAdvice, asks] = [advice('next'), advice('know'), result?.questions ?? []];
  // Three lines at first, whoever they come from. At least one is the model's when it was asked.
  const facts = nextAdvice.length ? Math.min(first, FIRST - 1) : first;
  const said = Math.max(1, FIRST - Math.min(facts, next.length));
  const hidden = all ? 0 : Math.max(0, next.length - facts) + Math.max(0, nextAdvice.length - said);
  const suggestion = (item: Advice) => <AdviceRow key={item.key} {...{ item, record, collection, title, guidance, onOpen }} />;
  const origin = result && <AdviceOrigin result={result} />;
  const suggest = ai && <SuggestButton key={record.id} ai={ai} guidance={guidance} />;
  const tab = (name: 'know' | 'questions', count: number, icon: ReactNode) => count > 0 && (
    <Button type="button" size="sm" variant={shown === name ? 'secondary' : 'ghost'} className="h-7 px-2" aria-expanded={shown === name} aria-controls={`${id}-${name}`}
      onClick={() => setShown(shown === name ? undefined : name)}>
      {icon}{t(`guidance.${name}`)}<span className="text-muted-foreground tabular-nums">{count}</span>
    </Button>
  );
  const away = data.away.length > 0 && <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-muted-foreground" disabled={guidance.busy} onClick={() => guidance.restore(data.away)}>{t('insight.away', { n: data.away.length })}</Button>;
  if (!data.facts.length && !data.questions.length && !result && !data.insights.length && !away) return (
    <div className="space-y-2"><p className="flex items-center gap-2 text-muted-foreground text-sm"><Lightbulb aria-hidden="true" className="size-4 shrink-0" />{t(data.finished ? 'guidance.finished' : 'guidance.none')}</p>{suggest}</div>
  );
  return (
    <section aria-labelledby={id} data-record-guidance="" className="rounded-lg border text-sm">
      <div className="flex items-center gap-1 pr-1"><h3 id={id} className="min-w-0 flex-1">
        <button type="button" aria-expanded={!folded} aria-controls={`${id}-body`} onClick={() => { writePreference(FOLDED, String(!folded)); setFolded(!folded); }}
          className="flex w-full min-w-0 items-center gap-2 rounded-lg px-3 py-2 text-left font-semibold">
          <Lightbulb aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span className="mr-auto">{t('guidance.title')}{folded && <span className="font-normal text-muted-foreground"> · {t('guidance.count', { n: Math.min(INSIGHTS_SHOWN, data.insights.length) + data.facts.length + (result?.items.length ?? 0) })}</span>}</span>
          <ChevronDown aria-hidden="true" className={`size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none ${folded ? '' : 'rotate-180'}`} />
        </button>
      </h3>
        {insights.waiting > 0 && !folded && <Button type="button" size="sm" variant="secondary" className="h-7 px-2" onClick={insights.showAll}>{t(insights.waiting === 1 ? 'insight.one' : 'insight.many', { n: insights.waiting })}</Button>}
      </div>
      {!folded && <div id={`${id}-body`} className="space-y-2 px-3 pb-2">
        {insights.shown.length > 0 && <Origin label={t('insight.title')}><Rows items={insights.shown} render={(insight) => <InsightRow key={insight.key} {...{ insight, record, collection, title, guidance, onOpen }} />} /></Origin>}
        {next.length > 0 && <Origin label={t('guidance.fromData')}><ul className="divide-y">{(all ? next : next.slice(0, facts)).map(row)}</ul></Origin>}
        {result && nextAdvice.length > 0 && <Origin label={origin}><ul className="divide-y">{(all ? nextAdvice : nextAdvice.slice(0, said)).map(suggestion)}</ul></Origin>}
        {result && !result.items.length && !asks.length && <p className="text-muted-foreground text-xs">{t('advice.nothing', { model: nameOf({ ...result, provider: result.provider ?? '' }) })}{result.old && ` ${t('advice.old')}`}</p>}
        <div className="-mx-1 flex flex-wrap items-center gap-1 empty:hidden">
          {hidden > 0 && <More n={hidden} onClick={() => setAll(true)} />}
          {tab('know', know.length + knowAdvice.length, <Info aria-hidden="true" />)}
          {tab('questions', data.questions.length + asks.length, <CircleHelp aria-hidden="true" />)}
          {away}
        </div>
        {suggest}
        {shown === 'know' && know.length + knowAdvice.length > 0 && <div id={`${id}-know`} className="space-y-2">
          {know.length > 0 && <Origin label={t('guidance.fromData')}><Rows items={know} render={row} /></Origin>}
          {knowAdvice.length > 0 && <Origin label={origin}><ul className="divide-y">{knowAdvice.map(suggestion)}</ul></Origin>}
        </div>}
        {shown === 'questions' && <div id={`${id}-questions`} className="space-y-2">{data.questions.length > 0 && <Origin label={t('guidance.fromData')}><ul>
          {data.questions.map((kind) => <Question key={kind} text={t(`guidance.question.${kind}`, { title })} onAsk={guidance.ask} />)}
        </ul></Origin>}
          {asks.length > 0 && <Origin label={origin}><ul>{asks.map((text) => <Question key={text} text={text} onAsk={guidance.ask} />)}</ul></Origin>}</div>}
      </div>}
    </section>
  );
}

/** Where the lines below it come from, so facts and suggestions are never mixed. */
export function Origin({ label, children }: { label: ReactNode; children: ReactNode }) {
  return <div><p className="text-muted-foreground text-xs">{label}</p>{children}</div>;
}

export function Rows<T>({ items, render }: { items: T[]; render: (item: T) => ReactNode }) {
  const [all, setAll] = useState(false);
  return <>
    <ul className="divide-y">{(all ? items : items.slice(0, FIRST)).map(render)}</ul>
    {!all && items.length > FIRST && <More n={items.length - FIRST} onClick={() => setAll(true)} />}
  </>;
}

function More({ n, onClick }: { n: number; onClick: () => void }) {
  const { t } = useI18n();
  return <Button type="button" size="sm" variant="ghost" className="h-7 px-2" onClick={onClick}>{t('timeline.more', { n })}</Button>;
}

export function Question({ text, onAsk }: { text: string; onAsk: (question: string) => void }) {
  const { t } = useI18n();
  return <li><button type="button" title={t('guidance.askHint')} onClick={() => onAsk(text)}
    className="w-full rounded-md py-1.5 text-left hover:underline [overflow-wrap:anywhere]">{text}</button></li>;
}
