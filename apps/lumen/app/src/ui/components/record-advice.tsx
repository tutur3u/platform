import {
  CalendarClock, CircleHelp, Copy, GitCompareArrows, Hourglass, Link2, ListPlus, MessageCircleQuestion, RefreshCw, Scale, Sparkles, UsersRound,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useEffect, useState } from 'react';
import { plainText } from '../../domain/plain-text';
import type { Advice, AdviceState } from '../../guidance/types';
import { same } from '../../models/alternative';
import type { FinderModel } from '../../review/types';
import type { GuidanceActions } from '../guidance-api';
import { useI18n } from '../i18n';
import { dueField } from '../lib/due-field';
import { useModelName } from '../model-choice-api';
import type { Collection, LinkedRecord, StoredRecord } from '../types';
import { CostStopped } from './cost-stopped';
import { DateText, useDates } from './date-text';
import { ModelFailure } from './model-failure';
import { ModelHere } from './model-here';
import { useRuns } from './model-runs';
import { Dated, GuidanceRow, Small } from './record-guidance-row';

const ICONS: Record<Advice['kind'], typeof Sparkles> = {
  task: ListPlus, date: CalendarClock, link: Link2, ask: MessageCircleQuestion,
  old: Hourglass, missing: CircleHelp, similar: Copy, conflict: GitCompareArrows, people: UsersRound, decision: Scale,
};

/** One thing the model suggested, why, and the records it rests on. Nothing happens until it is accepted. */
export function AdviceRow({ item, record, collection, title, guidance, onOpen }: {
  item: Advice; record: StoredRecord; collection: Collection; title: string; guidance: GuidanceActions; onOpen: (target: LinkedRecord) => void;
}) {
  const { t } = useI18n();
  const dates = useDates();
  const { apply, busy } = guidance;
  const { kind, target } = item;
  const keys = [item.key];
  // That it rests on the open record goes without saying when there is more.
  const others = item.basis.filter((other) => other.id !== record.id);
  const basis = others.length ? others : item.basis;
  const due = dueField(collection.fields);
  const question = kind === 'ask' ? item.text : t('advice.ask.about', { title, text: item.text });
  const act = (label: string, onClick: () => void) => <Button type="button" size="sm" variant="outline" className="h-7 px-2.5" disabled={busy} onClick={onClick}>{label}</Button>;
  const task = () => apply({ do: 'task', title: item.text, details: item.why, due: item.due, keys }, t('guidance.taskAdded'));
  return (
    <GuidanceRow wide icon={ICONS[kind]} name={plainText(item.text)} heading={<span className="font-medium">{plainText(item.text)}</span>} busy={busy}
      why={<>
        {plainText(item.why)}{item.due && kind === 'task' && <> <Dated text="guidance.due" date={item.due} />.</>} <span>{t('advice.basis')}: {basis.map((other, index) => <span key={other.id}>{index > 0 && ', '}
          {other.id === record.id ? title : <button type="button" onClick={() => onOpen(other)} className="text-left underline">{other.title || t('records.untitled')}</button>}</span>)}</span>
      </>}
      onAsk={() => guidance.ask(question)} onDismiss={() => guidance.dismiss(item.key)}>
      {kind === 'task' ? act(t('guidance.addTask'), task)
        : kind === 'date' ? due && item.due && act(t('advice.setDate', { date: dates.exact(item.due) }), () => apply({ do: 'set', record: record.id, field: due.key, value: item.due!, keys }, t('guidance.dateSet')))
          : kind === 'link' ? target && act(t('relationships.save'), () => apply({ do: 'link', target: target.id, label: item.label || undefined, keys }, t('relationships.linked', { name: target.title || t('records.untitled') })))
            : kind === 'ask' ? act(t('advice.ask'), () => guidance.ask(question))
              : <Small label={`${t('guidance.addTask')}: ${item.text}`} hint={t('guidance.addTask')} disabled={busy} onClick={task}><ListPlus aria-hidden="true" /></Small>}
    </GuidanceRow>
  );
}

/** Whose words follow, when, and whether the record changed since. */
export function AdviceOrigin({ result }: { result: NonNullable<AdviceState['result']> }) {
  const { t } = useI18n();
  const nameOf = useModelName(result);
  return <><span title={result.model}>{t('advice.from', { model: nameOf({ ...result, provider: result.provider ?? '' }) })}</span> · <DateText value={result.at} clock="minutes" />{result.old && <span className="text-foreground"> · {t('advice.old')}</span>}</>;
}

/** Asks the model named beside it, or another one picked for this time. After a failure it says why and what to try. */
export function SuggestButton({ ai, guidance }: { ai: AdviceState; guidance: GuidanceActions }) {
  const { t } = useI18n();
  const [picked, setPicked] = useState<FinderModel>();
  const { model: usual, result } = ai;
  const at = result?.at;
  // A picked model counts for one answer.
  useEffect(() => setPicked(undefined), [at]);
  const model = picked ?? usual;
  const nameOf = useModelName(model, guidance.asking, ai.asked);
  const runs = useRuns(model, guidance.asking, ai.asked);
  /** What a model does, and then where the records go. */
  const says = (key: 'advice.hint' | 'advice.working', item: FinderModel) => `${t(key, { model: nameOf(item) })} ${t(`find.place.${runs(item)}`, { provider: item.label })}`;
  const run = (item: FinderModel) => guidance.suggest(item, !same(item, usual));
  const reading = guidance.asking ?? (ai.working ? ai.asked ?? usual : null);
  if (reading) return (
    <p role="status" className="flex min-h-8 w-full min-w-0 items-center gap-2 text-muted-foreground text-sm"><Sparkles aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-pulse" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{says('advice.working', reading)}</span></p>
  );
  const failed = guidance.refused ?? (ai.error && ai.asked ? { error: ai.error, model: ai.asked } : null);
  if (failed) return <ModelFailure job="suggest" {...failed} picked={picked} limit={ai.over ? t('advice.over') : undefined} onPick={setPicked} onRun={run} />;
  const again = result && !result.old;
  return (
    <div className="flex w-full min-w-0 flex-wrap items-center gap-2">
      <Button type="button" size="sm" variant={again ? 'outline' : 'default'} className="h-8" disabled={!model} title={model ? says('advice.hint', model) : t('advice.noModel')} onClick={() => model && run(model)}>
        {again ? <RefreshCw aria-hidden="true" /> : <Sparkles aria-hidden="true" />}{t(again ? 'advice.again' : 'advice.suggest')}
      </Button>
      <ModelHere job="suggest" value={model} onChange={setPicked} />
      {ai.over && model?.place === 'cloud' && <p className="w-full text-xs">{t('advice.over')}</p>}
      {!again && usual?.place === 'cloud' && <CostStopped className="w-full" />}
    </div>
  );
}
