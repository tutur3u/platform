import { ChevronDown, CircleAlert, CircleCheck, CircleX, LockKeyhole, LockOpen, TriangleAlert } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { type ReactNode, useId, useState } from 'react';
import type { BenchmarkFile, BenchmarkResult } from '../../../benchmark/format';
import { type BenchmarkEntry, type BenchmarkGroup, correctionsOf, fitsComputer, withdrawn } from '../../../benchmark/published';
import { wrongKinds } from '../../../benchmark/reading';
import type { Machine } from '../../../local-ai/machine';
import { DateText } from '../../components/date-text';
import { Fact, IconButton } from '../../components/icon-fact';
import { useI18n } from '../../i18n';
import { useFigures } from './facts';
import { ScoreRange } from './score-range';

const FITS = { fits: [CircleCheck, 'good'], tight: [CircleAlert, 'warning'], tooBig: [CircleX, undefined] } as const;
/** The columns need this much room, whatever the window: the sidebar takes a part of it. With less, a row is a card. */
const WIDE = 'hidden p-2 text-right tabular-nums @[60rem]:table-cell';
const FIGURE = `${WIDE} whitespace-nowrap leading-8`;
const LINE = 'block @[60rem]:table-row', CELL = 'block @[60rem]:table-cell';

type Shared = { file: BenchmarkFile; machine?: Pick<Machine, 'memoryBytes' | 'usableBytes'>; onSetUp: () => void };

/** One row for each model as it was run. Groups say who leads; the order inside a tied group says nothing. */
export function ResultsTable({ groups, ...shared }: Shared & { groups: readonly BenchmarkGroup[] }) {
  const { t } = useI18n();
  // Memory is only ever measured for a model on our own computers.
  const local = groups.some(({ entries }) => entries.some(({ result }) => result.model.open)), columns = local ? 8 : 7;
  const head = (label: string, tip?: string) => <th scope="col" className={`${WIDE} align-bottom font-medium`} title={tip}>{label}</th>;
  return (
    <div className="@container rounded-xl border bg-card">
      <table className="block w-full text-left text-sm @[60rem]:table">
        <caption className="sr-only">{t('bench.caption')}</caption>
        <thead className="hidden border-b text-muted-foreground text-xs @[60rem]:table-header-group">
          <tr>
            <th scope="col" className="w-[30%] p-2 pl-4 align-bottom font-medium">{t('bench.model')}</th>
            <th scope="col" className="w-[24%] p-2 align-bottom font-medium" title={t('bench.scoreTip')}>{t('bench.score')}</th>
            {head(t('bench.firstWord'))}{head(t('bench.speed'))}{local && head(t('bench.memory'), t('bench.memoryTip'))}{head(t('bench.cost'))}{head(t('bench.date'))}
            <th scope="col" className="w-12 p-2"><span className="sr-only">{t('bench.more')}</span></th>
          </tr>
        </thead>
        {groups.map((group, index) => (
          <tbody key={group.entries[0]!.result.id} className="block border-b last:border-b-0 @[60rem]:table-row-group">
            <tr className={LINE}><th scope="rowgroup" colSpan={columns} className={`${CELL} px-4 pt-3 pb-1 font-medium text-muted-foreground text-xs`}>
              {t(index ? group.tied ? 'bench.group.belowTied' : 'bench.group.below' : group.tied ? 'bench.group.tied' : 'bench.group.best')}
            </th></tr>
            {group.entries.map((entry) => <Row key={entry.result.id} entry={entry} columns={columns} local={local} {...shared} />)}
          </tbody>
        ))}
      </table>
    </div>
  );
}

function Row({ entry, columns, local, file, machine, onSetUp }: Shared & { entry: BenchmarkEntry; columns: number; local: boolean }) {
  const { t } = useI18n();
  const figures = useFigures();
  const [open, setOpen] = useState(false);
  const details = useId();
  const { result, corrections } = entry, { model } = result;
  const fit = model.open ? fitsComputer(result, machine) : undefined;
  const [FitIcon, tone] = fit ? FITS[fit] : [];
  const kinds = wrongKinds(result);
  // Prices change, so the day they were read stands with the cost.
  const cost = <>
    <span title={model.open ? t('bench.costNoneTip') : undefined}>{figures.cost(result)}</span>
    {!model.open && result.cost && <span className="block text-muted-foreground text-xs">{t('bench.d.price')}{' '}<DateText value={result.cost.priceDate} relative={false} /></span>}
  </>;
  return <>
    <tr className="grid grid-cols-[minmax(0,1fr)_auto] align-top @[60rem]:table-row">
      <th scope="row" className={`${CELL} min-w-0 p-2 pl-4 font-normal`}>
        <span className="flex min-h-8 min-w-0 flex-wrap items-center gap-x-1.5">
          <Fact icon={model.open ? LockOpen : LockKeyhole} text={t(model.open ? 'bench.openWord' : 'bench.closedWord')} tip={t(model.open ? 'bench.openModel' : 'bench.closedModel')} />
          <span className="font-medium [overflow-wrap:anywhere]">{model.name}</span>
        </span>
        <span className="block text-muted-foreground text-xs [overflow-wrap:anywhere]">
          {!model.open && <><code>{model.id}</code>{' · '}</>}
          {[model.compression, result.skill?.name, figures.where(result), `${t('bench.d.reasoning')}: ${figures.reasoning(result)}`].filter(Boolean).join(' · ')}
        </span>
        {(fit || corrections.length > 0) && <span className="mt-1 flex flex-wrap items-center gap-1.5">
          {fit && FitIcon && <span className="fact" data-tone={tone}><FitIcon aria-hidden="true" className="size-3.5 shrink-0" />{t(`bench.fit.${fit}`)}</span>}
          {(fit === 'fits' || fit === 'tight') && <Button type="button" size="sm" variant="outline" className="h-7" aria-label={t('bench.setupNamed', { name: model.name })} onClick={onSetUp}>{t('bench.setup')}</Button>}
          {corrections.length > 0 && <span className="fact" data-tone="warning"><TriangleAlert aria-hidden="true" className="size-3.5" />{t('bench.d.correction')}</span>}
        </span>}
      </th>
      <td className={`${CELL} col-span-2 px-4 pb-3 @[60rem]:p-2`}>
        <ScoreRange entry={entry} />
        {kinds && <p className="mb-2 text-muted-foreground text-xs @[60rem]:mb-0">{t('bench.wrongKinds', { wrong: result.wrong, ...kinds })}</p>}
        <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-xs @lg:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)] @[60rem]:hidden">
          {([['firstWord', figures.firstWord(result)], ['speed', figures.speed(result)], ...(local ? [['memory', figures.memory(result)] as const] : []), ['cost', cost], ['date', <DateText key="date" value={result.date} relative={false} />]] as const).map(([name, value]) =>
            <Pair key={name} label={t(`bench.${name}`)}>{value}</Pair>)}
        </dl>
      </td>
      <td className={FIGURE}>{figures.firstWord(result)}</td>
      <td className={FIGURE}>{figures.speed(result)}</td>
      {local && <td className={FIGURE}>{figures.memory(result)}</td>}
      <td className={FIGURE}>{cost}</td>
      <td className={FIGURE}><DateText value={result.date} relative={false} /></td>
      <td className={`${CELL} col-start-2 row-start-1 p-2 text-right`}>
        <IconButton icon={ChevronDown} label={t('bench.details', { name: model.name })} aria-expanded={open} aria-controls={open ? details : undefined}
          className={open ? 'rotate-180' : undefined} onClick={() => setOpen(!open)} />
      </td>
    </tr>
    {open && <tr id={details} className={LINE}><td colSpan={columns} className={`${CELL} px-4 pb-4`}><Details file={file} entry={entry} /></td></tr>}
  </>;
}

const Pair = ({ label, children }: { label: string; children: ReactNode }) =>
  <><dt className="text-muted-foreground">{label}</dt><dd className="text-right tabular-nums [overflow-wrap:anywhere]">{children}</dd></>;

function Details({ file, entry: { result, earlier } }: { file: BenchmarkFile; entry: BenchmarkEntry }) {
  const { t } = useI18n();
  const figures = useFigures();
  const { model, engine, settings, skill, cost } = result;
  const text = (value: string | null) => value ?? t('bench.d.unknown');
  const chosen = <T,>(value: T | null, show: (value: T) => string) => value === null ? t('bench.d.default') : show(value);
  const tokens = (value: number | null) => value === null ? t('bench.d.unknown') : t('bench.d.tokens', { n: figures.number(value) });
  const rows: [string, ReactNode][] = [
    [t('bench.d.id'), <code key="id">{model.id}</code>],
    [t('bench.d.version'), text(model.version)],
    ...(model.open ? [[t('bench.d.compression'), text(model.compression)] as [string, ReactNode]] : []),
    [t('bench.d.engine'), [engine.name, engine.version].filter(Boolean).join(' ')],
    [t('bench.d.context'), tokens(settings.contextTokens)], [t('bench.d.output'), tokens(settings.maxOutputTokens)],
    [t('bench.d.reasoning'), figures.reasoning(result)], [t('bench.d.temperature'), chosen(settings.temperature, (n) => figures.number(n, 2))],
    [t('bench.d.skill'), skill ? `${skill.name} ${skill.version}` : t('bench.d.skillNone')],
    [t('bench.d.testSet'), result.testSet], [t('bench.d.prompt'), result.promptVersion], [t('bench.d.lumen'), text(result.lumenVersion)],
    [t('bench.d.cases'), result.runs === 1 ? t('bench.d.casesOnce', { cases: result.cases }) : t('bench.d.casesValue', { cases: result.cases, runs: result.runs })],
    [t('bench.d.counts'), [result.right, result.wrong, result.failed].map((n) => figures.number(n)).join(' · ')],
    ...(model.open ? [[t('bench.d.load'), figures.load(result)] as [string, ReactNode]] : []),
    ...(cost ? [[t('bench.d.spent', { n: figures.number(result.cases * result.runs) }), figures.usd(cost.usd)], [t('bench.d.price'), <DateText key="price" value={cost.priceDate} relative={false} />]] as [string, ReactNode][] : []),
    ...(result.notes ? [[t('bench.d.notes'), result.notes] as [string, ReactNode]] : []),
  ];
  return (
    <div className="space-y-3 rounded-lg bg-muted/50 p-3">
      <Corrections file={file} result={result} />
      <dl className="grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2 xl:grid-cols-3">
        {rows.map(([label, value]) => <div key={label} className="grid grid-cols-[9rem_minmax(0,1fr)] gap-2">
          <dt className="text-muted-foreground">{label}</dt><dd className="[overflow-wrap:anywhere]">{value}</dd>
        </div>)}
      </dl>
      {earlier.length > 0 && <section className="space-y-1 text-xs">
        <h3 className="font-medium">{t('bench.d.earlier')}</h3>
        <ul className="space-y-1">{earlier.map((run) => <li key={run.id}>
          <DateText value={run.date} relative={false} />{' · '}{t('bench.d.earlierRow', { right: run.right, total: run.cases * run.runs })}
          {withdrawn(file, run.id) && ` · ${t('bench.d.withdrawn')}`}
          <Corrections file={file} result={run} />
        </li>)}</ul>
      </section>}
    </div>
  );
}

/** What was wrong with a run, in the words published with it, each with its date. */
function Corrections({ file, result }: { file: BenchmarkFile; result: BenchmarkResult }) {
  const { t } = useI18n();
  const found = correctionsOf(file, result.id);
  if (!found.length) return null;
  return <ul className="space-y-1 text-xs">{found.map((item) => <li key={`${item.date} ${item.text}`} className="flex gap-1.5">
    <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-warning" />
    <span className="min-w-0 [overflow-wrap:anywhere]"><strong className="font-medium">{t('bench.d.correction')}, <DateText value={item.date} relative={false} />:</strong> {item.text}</span>
  </li>)}</ul>;
}
