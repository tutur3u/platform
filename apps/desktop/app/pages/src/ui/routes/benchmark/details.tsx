import { CircleAlert, CircleCheck, CircleX, TriangleAlert } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import type { ReactNode } from 'react';
import type { BenchmarkFile, BenchmarkResult } from '../../../benchmark/format';
import { type BenchmarkEntry, correctionsOf, fitsComputer, withdrawn } from '../../../benchmark/published';
import { wrongKinds } from '../../../benchmark/reading';
import type { Machine } from '../../../local-ai/machine';
import { DateText } from '../../components/date-text';
import { useI18n } from '../../i18n';
import { useFigures } from './facts';

const FITS = { fits: [CircleCheck, 'good'], tight: [CircleAlert, 'warning'], tooBig: [CircleX, undefined] } as const;

/** Everything about one result: first what its figures mean, then exactly how it ran. */
export function Details({ file, entry, machine, onSetUp }: { file: BenchmarkFile; entry: BenchmarkEntry; machine?: Pick<Machine, 'memoryBytes' | 'usableBytes'>; onSetUp: () => void }) {
  const { t } = useI18n();
  const figures = useFigures();
  const { result, earlier, levels } = entry, { model, engine, settings, skill, cost } = result;
  const kinds = wrongKinds(result), fit = model.open ? fitsComputer(result, machine) : undefined, [FitIcon, tone] = fit ? FITS[fit] : [];
  const text = (value: string | null) => value ?? t('bench.d.unknown');
  const chosen = <T,>(value: T | null, show: (value: T) => string) => value === null ? t('bench.d.default') : show(value);
  const tokens = (value: number | null) => value === null ? t('bench.d.unknown') : t('bench.d.tokens', { n: figures.number(value) });
  const rows: [string, ReactNode][] = [
    [t('bench.d.id'), <code key="id">{model.id}</code>],
    [t('bench.date'), <DateText key="date" value={result.date} relative={false} />],
    [t('bench.d.where'), figures.where(result)],
    [t('bench.d.reasoning'), figures.reasoning(result)],
    [t(settings.reasoning === 'off' ? 'bench.firstWord' : 'bench.d.firstWordReasoned'), figures.firstWord(result)],
    [t('bench.speed'), figures.speed(result)],
    [t('bench.cost'), figures.cost(result)],
    ...(cost ? [[t('bench.d.spent', { n: figures.number(result.cases * result.runs) }), figures.usd(cost.usd)], [t('bench.d.price'), <DateText key="price" value={cost.priceDate} relative={false} />]] as [string, ReactNode][] : []),
    ...(model.open ? [[t('bench.d.load'), figures.load(result)], [t('bench.d.peak'), figures.memory(result)], [t('bench.d.compression'), text(model.compression)]] as [string, ReactNode][] : []),
    [t('bench.d.counts'), [result.right, result.wrong, result.failed].map((n) => figures.number(n)).join(' · ')],
    [t('bench.d.cases'), result.runs === 1 ? t('bench.d.casesOnce', { cases: result.cases }) : t('bench.d.casesValue', { cases: result.cases, runs: result.runs })],
    [t('bench.d.version'), text(model.version)],
    [t('bench.d.engine'), [engine.name, engine.version].filter(Boolean).join(' ')],
    [t('bench.d.context'), tokens(settings.contextTokens)], [t('bench.d.output'), tokens(settings.maxOutputTokens)],
    [t('bench.d.temperature'), chosen(settings.temperature, (n) => figures.number(n, 2))],
    [t('bench.d.skill'), skill ? `${skill.name} ${skill.version}` : t('bench.d.skillNone')],
    [t('bench.d.testSet'), result.testSet], [t('bench.d.prompt'), result.promptVersion], [t('bench.d.lumen'), text(result.lumenVersion)],
    ...(result.notes ? [[t('bench.d.notes'), result.notes] as [string, ReactNode]] : []),
  ];
  return (
    <div className="space-y-3 rounded-lg bg-muted/50 p-3 text-xs">
      <p>{figures.score(entry)}{kinds && ` ${t('bench.wrongKinds', { wrong: result.wrong, ...kinds })}`}</p>
      {fit && FitIcon && <p className="flex flex-wrap items-center gap-2">
        <span className="fact" data-tone={tone}><FitIcon aria-hidden="true" className="size-3.5 shrink-0" />{t(`bench.fit.${fit}`)}</span>
        {fit !== 'tooBig' && <Button type="button" size="sm" variant="outline" className="h-7" aria-label={t('bench.setupNamed', { name: model.name })} onClick={onSetUp}>{t('bench.setup')}</Button>}
      </p>}
      <Corrections file={file} result={result} />
      <dl className="grid gap-x-6 gap-y-1 @[40rem]:grid-cols-2 @[64rem]:grid-cols-3">
        {rows.map(([label, value]) => <div key={label} className="grid grid-cols-[9rem_minmax(0,1fr)] gap-2">
          <dt className="text-muted-foreground">{label}</dt><dd className="[overflow-wrap:anywhere]">{value}</dd>
        </div>)}
      </dl>
      {([['bench.d.levels', levels], ['bench.d.earlier', earlier]] as const).map(([title, runs]) => runs.length > 0 && <section key={title} className="space-y-1">
        <h3 className="font-medium">{t(title)}</h3>
        <ul className="space-y-1">{runs.map((run) => <li key={run.id}>
          {runs === levels && `${figures.reasoning(run)} · `}<DateText value={run.date} relative={false} />{' · '}{t('bench.d.earlierRow', { right: run.right, total: run.cases * run.runs })}
          {withdrawn(file, run.id) && ` · ${t('bench.d.withdrawn')}`}
          <Corrections file={file} result={run} />
        </li>)}</ul>
      </section>)}
    </div>
  );
}

/** What was wrong with a run, in the words published with it, each with its date. */
function Corrections({ file, result }: { file: BenchmarkFile; result: BenchmarkResult }) {
  const { t } = useI18n();
  const found = correctionsOf(file, result.id);
  if (!found.length) return null;
  return <ul className="space-y-1">{found.map((item) => <li key={`${item.date} ${item.text}`} className="flex gap-1.5">
    <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-warning" />
    <span className="min-w-0 [overflow-wrap:anywhere]"><strong className="font-medium">{t('bench.d.correction')}, <DateText value={item.date} relative={false} />:</strong> {item.text}</span>
  </li>)}</ul>;
}
