import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { FolderOpen, Play, Square } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import type { ReactNode } from 'react';
import type { ImportOutcome } from '../../../mind/import-outcome';
import type { ImportReport } from '../../../mind/import-report';
import type { ImportState } from '../../../mind/import-states';
import { RecordLink } from '../../components/record-link';
import { WorkIcon } from '../../components/work-icon';
import { importRunsQuery } from '../../import-api';
import { counted } from '../../lib/counted';
import { goneThrough, type ImportMoment, importPath, type PathStep, tookOf } from '../../lib/import-path';
import { useWork, useWorkAction } from '../../work-api';
import { ImportFlow } from './import-flow';
import { Card, FINAL, ReadBar, useImportWords } from './import-parts';
import { ReadLegend } from './import-progress';
import type { ImportSearch } from './search';

type Show = (part: Partial<ImportSearch>) => void;
interface Now { report: ImportReport; outcome?: ImportOutcome; moment: ImportMoment; onShow: Show }

/** What is true of this import now: one sentence, the way its files take and, once it is over, what came of it. */
export function ImportNow({ report, outcome, moment, running, onShow }: Now & { running: boolean }) {
  const { t, number } = useImportWords();
  const says = useSentence(report, moment);
  const { source, files } = report;
  const left = files.waiting ?? 0;
  const past = goneThrough(files);
  // Lumen was started again and has not counted what is left. A bar would look full.
  const uncounted = files.waiting === null && moment !== 'over';
  const act = useWorkAction();
  const press = (action: 'pause' | 'resume') => act.mutate({ id: `read:${source.id}`, action });
  const minutes = moment === 'reading' && report.perMinute && left ? Math.round(left / report.perMinute) : null;
  const percent = past + left ? Math.floor(past / (past + left) * 10) * 10 : 0;
  return (
    <section aria-label={t('read.now')} data-import-now={moment} className="space-y-5 rounded-lg border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-72 space-y-1">
          <p className="text-balance font-semibold text-xl tabular-nums sm:text-2xl">{says}</p>
          {/* Its line is kept while reading goes on, so nothing moves when the time is known. */}
          {moment === 'reading' ? <p className="min-h-5 text-muted-foreground text-sm tabular-nums">{minutes !== null && (minutes < 1 ? t('read.leftSoon') : t(counted('read.left', minutes), { n: number(minutes), speed: number(report.perMinute!) }))}</p>
            : moment === 'over' && <Ended report={report} />}
          {/* Said every tenth and at each new stage, not with every file. */}
          <p role="status" className="sr-only">{moment === 'reading' ? t('read.percent', { n: percent }) : says}</p>
        </div>
        <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:[&>*]:flex-1">
          {/* While Autopilot is paused, only its own button goes on, for that starts all of its work and not just this import. */}
          {source.undone ? null : moment === 'stopped' ? running && <Button size="sm" disabled={act.isPending} onClick={() => press('resume')}><Play aria-hidden="true" />{t('importing.goOn')}</Button>
            : (moment === 'reading' || moment === 'looking' || moment === 'soon') && <Button size="sm" variant="outline" disabled={act.isPending} onClick={() => press('pause')}><Square aria-hidden="true" />{t('importing.stop')}</Button>}
          <Button asChild size="sm" variant={moment === 'over' ? 'default' : 'outline'}><Link to="/home"><FolderOpen aria-hidden="true" />{t('importing.project')}</Link></Button>
        </div>
      </div>
      <Path report={report} outcome={outcome} moment={moment} onShow={onShow} />
      {past + left > 0 && <div className="space-y-2.5">
        {!uncounted && <ReadBar thick parts={{ done: files.done, skipped: files.skipped, failed: files.failed, waiting: left }} />}
        <ReadLegend report={report} onShow={(state: ImportState) => onShow({ state })} />
      </div>}
      {moment === 'over' && outcome && <div className="border-t pt-4"><ImportFlow outcome={outcome} onShow={onShow} /></div>}
    </section>
  );
}

/** Always true now, and made of counted numbers only. */
function useSentence({ files, look, records, connected, after }: ImportReport, moment: ImportMoment) {
  const { t, number, files: words, records: made, links } = useImportWords();
  const past = goneThrough(files);
  const all = past + (files.waiting ?? 0);
  if (moment === 'soon') return after ? t('importing.turn', { name: after }) : t('importing.soon');
  if (moment === 'looking') return t('importing.looking', { files: words(look?.files ?? 0) });
  if (moment === 'reading') return t('importing.reading', { done: number(past), files: words(all), records: made(records) });
  if (moment === 'linking') return t('importing.linking', { files: words(all), records: made(records) });
  if (moment === 'stopped' && past && files.waiting === null) return t('importing.stoppedUncounted', { files: words(past), records: made(records) });
  if (moment === 'stopped') return past ? t('importing.stopped', { done: number(past), files: words(all), records: made(records) }) : t('importing.stoppedEarly');
  if (!all) return t('read.nothing');
  if (!files.done) return t('importing.none', { files: words(all) });
  const values = { files: words(all), done: number(files.done), records: made(files.done) };
  const part = files.done < all;
  return connected?.links ? t(part ? 'read.resultPartLinks' : 'read.resultLinks', { ...values, links: links(connected.links) }) : t(part ? 'read.resultPart' : 'read.result', values);
}

/** How long it took and what it cost. Reading asks no model and sends nothing. */
function Ended({ report: { source, files } }: { report: ImportReport }) {
  const { t, language } = useImportWords();
  const took = tookOf(source.createdAt, useQuery(importRunsQuery(source.id)).data);
  if (!goneThrough(files)) return null;
  const [value, unit] = took === null ? [] : took < 90_000 ? [Math.round(took / 1_000), 'second'] : took < 90 * 60_000 ? [Math.round(took / 60_000), 'minute'] : [Math.round(took / 3_600_000), 'hour'];
  const time = value !== undefined && new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: 'long' }).format(value);
  return <p className="min-h-5 text-muted-foreground text-sm tabular-nums">{[time && t('importing.took', { time }), t('importing.free')].filter(Boolean).join('. ')}.</p>;
}

/** The five steps in a row, or one under the other where a row does not fit. */
function Path({ report, outcome, moment, onShow }: Now) {
  const { t, number, folders } = useImportWords();
  const { jobs } = useWork();
  const again = report.reasons.reduce((sum, { reason, n }) => FINAL.includes(reason) ? sum : sum + n, 0);
  const steps = importPath({ report, outcome, moment, again, jobs });
  const over = moment === 'over';
  const way = 'rounded-sm text-left underline underline-offset-2 hover:text-foreground';
  /** One short line under each number: what it means, or what can be done. */
  const note = ({ id, sign, n, open }: PathStep): ReactNode => {
    if (id === 'in') return moment === 'looking' ? t('path.counting') : report.look?.complete && report.look.folders > 0 && t('path.folders', { folders: folders(report.look.folders) });
    if (id === 'read') return open ? <button type="button" className={way} onClick={() => onShow({ state: report.files.failed ? 'failed' : 'skipped' })}>{t('path.unread', { n: number(open) })}</button> : null;
    if (id === 'found') return n ? t('path.each') : null;
    if (id === 'linked') return moment === 'linking' || sign === 'working' ? t('path.linking') : !over ? t('path.after')
      : open ? <Link to="/graph" search={{ view: 'links', review: 'connect', source: report.source.id }} className={way}>{t('path.check', { n: number(open) })}</Link>
      : !n && report.records > 0 ? <Link to="/graph" search={{ view: 'links', review: 'connect' }} className={way}>{t('path.findLinks')}</Link> : report.connected && n ? t(counted('path.joined', report.connected.records), { n: number(report.connected.records) }) : null;
    return !over ? t('path.last') : sign === 'working' ? t('path.meaning') : n ? <Link to="/chat" className={way}>{t('path.askNow')}</Link> : null;
  };
  return (
    <ol aria-label={t('path.title')} className="grid gap-y-3 sm:grid-cols-5">
      {steps.map((step, at) => <li key={step.id} data-step={step.id} data-sign={step.sign} aria-current={step.sign === 'working' ? 'step' : undefined}
        className="grid min-w-0 grid-cols-[1rem_minmax(0,1fr)_auto] items-start gap-x-2.5 text-sm sm:block sm:space-y-1.5">
        <span className="flex items-center gap-2 pt-0.5 sm:pt-0">
          <WorkIcon sign={step.sign} percent={step.percent} />
          {at < steps.length - 1 && <span aria-hidden="true" className={cn('mr-2 hidden h-px flex-1 sm:block', step.sign === 'done' ? 'bg-success' : 'bg-border')} />}
        </span>
        <span className="min-w-0 sm:block sm:pr-3">
          <span className={cn('font-medium', step.sign === 'waiting' && 'text-muted-foreground')}>{t(`path.${step.id}`)}</span><span className="sr-only">: {t(`path.sign.${step.sign}`)}</span>
          <span className="block min-h-4 text-muted-foreground text-xs sm:hidden">{note(step)}</span>
        </span>
        <span className={cn('font-semibold tabular-nums sm:block sm:min-h-8 sm:text-2xl', step.n === undefined && 'text-muted-foreground')}>{step.n === undefined ? <span aria-hidden="true">–</span> : number(step.n)}</span>
        <span className="hidden min-h-8 pr-3 text-muted-foreground text-xs sm:block">{note(step)}</span>
      </li>)}
    </ol>
  );
}

/** The files Lumen is at, with the record each became, and at once what could not be read. */
export function InWork({ report, onShow }: { report: ImportReport; onShow: Show }) {
  const { t, number, why } = useImportWords();
  const name = (path: string) => path.slice(path.lastIndexOf('/') + 1);
  const { current, latest, reasons } = report;
  return (
    <Card title={t('importing.work')} hint={t('importing.workHint')}>
      <ul className="divide-y text-sm">
        <li className="flex min-h-12 min-w-0 items-center gap-2.5 pb-2">
          <WorkIcon sign="working" /><span className="min-w-0 flex-1"><span className="block truncate font-medium" title={current ?? undefined}>{current ? name(current) : t('importing.next')}</span><span className="block text-muted-foreground text-xs">{t('read.current')}</span></span>
        </li>
        {latest.map(({ path, record, topics }) => <li key={path} className="flex min-h-14 min-w-0 items-center gap-2.5 py-2">
          <WorkIcon sign="done" />
          <span className="min-w-0 flex-1"><span className="block truncate" title={path}>{name(path)}</span>
            <RecordLink record={record} className="max-w-full text-xs" />{topics && <span className="block truncate text-muted-foreground text-xs" title={topics}>{t('read.topics', { topics })}</span>}</span>
        </li>)}
      </ul>
      {reasons.length > 0 && <div className="mt-3 space-y-1 border-t pt-3 text-sm">
        <h4 className="text-muted-foreground text-xs">{t('importing.unread')}</h4>
        <ul>{reasons.map(({ state, reason, n }) => <li key={`${state} ${reason}`}>
          <button type="button" className="-mx-2 flex min-h-8 w-[calc(100%+1rem)] items-center gap-3 rounded-md px-2 text-left hover:bg-accent" onClick={() => onShow({ state, reason })}>
            <span className="min-w-0 flex-1">{why(reason)}</span><span className="font-medium tabular-nums">{number(n)}</span></button></li>)}</ul>
      </div>}
    </Card>
  );
}
