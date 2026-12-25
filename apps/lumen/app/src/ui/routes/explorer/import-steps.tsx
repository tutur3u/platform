import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { ImportReport } from '../../../mind/import-report';
import { type SourceSteps, STEP_TASKS, type StepDone, type StepTask } from '../../../mind/step-tasks';
import { useDates } from '../../components/date-text';
import { importStepsQuery, usd, useModelName } from '../../import-page-api';
import { counted } from '../../lib/counted';
import { MODEL_SOURCES } from '../../lib/model-sources';
import type { StepId } from '../../lib/import-path';
import { Card, useImportWords } from './import-parts';

/** The steps of the way in which a model can take part. All others are done by Lumen itself. */
const BY_MODEL: Partial<Record<StepId, StepTask>> = { linked: 'links', ask: 'index' };

/** Names and numbers of what was recorded, in words. */
function useStepWords(steps: readonly StepDone[] = []) {
  const { t, language, number, files } = useImportWords();
  const name = useModelName(...steps);
  const time = (ms: number) => {
    if (ms < 1_000) return t('did.moment');
    const [value, unit] = ms < 90_000 ? [ms / 1_000, 'second'] : ms < 90 * 60_000 ? [ms / 60_000, 'minute'] : [ms / 3_600_000, 'hour'];
    return new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: 0 }).format(value);
  };
  const cost = ({ place, counts }: StepDone & { counts: NonNullable<StepDone['counts']> }) => {
    const { costUsd, unpriced, requests } = counts;
    if (unpriced === requests) return t('did.costUnknown');
    if (unpriced) return t('did.costPart', { cost: usd(costUsd, language), n: number(unpriced) });
    return place !== 'cloud' && !costUsd ? t('did.free') : usd(costUsd, language);
  };
  return {
    name: (step: StepDone) => name(step),
    // Nobody noted whether LM Studio was linked with another computer then, so only its name is said.
    where: ({ place, provider }: StepDone) => place === 'cloud' || (place === 'device' && provider === 'lmstudio') ? MODEL_SOURCES.find(({ id }) => id === provider)?.label ?? provider : t(`here.place.${place}`),
    numbers: (step: StepDone) => {
      const { counts } = step;
      if (!counts) return t('did.onlyModel');
      return [step.task === 'media' ? files(counts.requests) : t(counted('did.requests', counts.requests), { n: number(counts.requests) }), ...(counts.failed ? [t('did.failed', { n: number(counts.failed) })] : []), time(counts.ms), cost({ ...step, counts })].join(', ');
    },
  };
}

/** One short line under a step of the way: what did it. Nothing until that is known. */
export function useDoneBy(source: string) {
  const { t } = useImportWords();
  const data = useQuery(importStepsQuery(source)).data;
  const { name } = useStepWords(data?.steps);
  return (id: StepId) => {
    const task = BY_MODEL[id];
    if (!data) return null;
    if (!task) return t('did.here');
    return [...new Set(data.steps.filter((step) => step.task === task).map(name))].join(', ') || t(data.recorded ? 'did.none' : 'did.unknown');
  };
}

/** Every step with what did it, how often it was asked, how long that took and what it cost. */
export function DoneBy({ report }: { report: ImportReport }) {
  const { t } = useImportWords();
  const dates = useDates();
  const data = useQuery(importStepsQuery(report.source.id)).data;
  if (!data) return null;
  const unread = report.reasons.reduce((sum, { reason, n }) => reason === 'data_media_needs_setup' || reason === 'data_pictures_off' ? sum + n : sum, 0);
  return (
    <Card title={t('did.title')}>
      <dl className="divide-y text-sm">
        <Row name={t('did.files')}><p>{t('did.here')}</p></Row>
        {(unread > 0 || data.steps.some(({ task }) => task === 'media')) && <Row name={t('did.media')}><Media data={data} unread={unread} /></Row>}
        {STEP_TASKS.filter((task) => task !== 'media').map((task) => <Row key={task} name={t(`did.${task}`)}><Models task={task} data={data} /></Row>)}
      </dl>
      {data.since !== null && <p className="mt-3 text-muted-foreground text-xs">{t('did.since', { date: dates.full(data.since, 'minutes') })}</p>}
    </Card>
  );
}

const Row = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="grid gap-x-4 gap-y-0.5 py-2 first:pt-0 last:pb-0 sm:grid-cols-[2fr_3fr]"><dt className="text-muted-foreground">{name}</dt><dd className="min-w-0 space-y-2">{children}</dd></div>
);

/** The programs that read pictures and sound, by the name they gave. What they left out is said beside them. */
function Media({ data, unread }: { data: SourceSteps; unread: number }) {
  const { t, number } = useImportWords();
  const steps = data.steps.filter(({ task }) => task === 'media');
  const words = useStepWords(steps);
  return <>
    {steps.map((step) => <div key={`${step.provider} ${step.model}`}><p>{t('did.mediaBy', { name: step.model })}</p><p className="text-muted-foreground text-xs tabular-nums">{words.numbers(step)}</p></div>)}
    {unread > 0 && <p className="text-muted-foreground">{steps.length ? t('path.unread', { n: number(unread) }) : t('did.mediaNot')}</p>}
  </>;
}

function Models({ task, data }: { task: StepTask; data: SourceSteps }) {
  const { t, number } = useImportWords();
  const steps = data.steps.filter((step) => step.task === task);
  const words = useStepWords(data.steps);
  if (!steps.length) return <p className="text-muted-foreground">{t(data.recorded ? 'did.none' : 'did.unknown')}</p>;
  return steps.map((step) => <div key={`${step.provider} ${step.model} ${step.place}`}>
    <p className="[overflow-wrap:anywhere]"><span className="font-medium" title={step.model}>{words.name(step)}</span>, {words.where(step)}</p>
    <p className="text-muted-foreground text-xs tabular-nums">{words.numbers(step)}</p>
    {Boolean(step.counts?.mixed) && <p className="text-muted-foreground text-xs">{t('did.mixed', { n: number(step.counts!.mixed) })}</p>}
  </div>);
}
