import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Check, Pause, Play, Square } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Progress } from '@tuturuuu/ui/progress';
import { cn } from '@tuturuuu/utils/format';
import { type ReactNode, useEffect, useState } from 'react';
import type { Ended } from '../../work/details';
import type { WorkAction, WorkJob } from '../../work/types';
import { clock } from '../lib/find-run';
import { percentDone } from '../lib/work-view';
import { mindStatusQuery, useMindSettings } from '../mind-api';
import { usd } from '../model-catalog-api';
import { FINAL, useImportWords } from '../routes/explorer/import-parts';
import { useWork, useWorkAction, useWorkAgain, useWorkWords, workDetailsQuery } from '../work-api';
import { DateText } from './date-text';
import { WorkIcon } from './work-icon';

/** Everything that takes time: what goes on now, what could not be read, and what ended lately. */
export function WorkList({ close }: { close: () => void }) {
  const { jobs, files } = useWork();
  const { t, quiet } = useWorkWords();
  const { number, why } = useImportWords();
  const running = useQuery(mindStatusQuery).data?.settings.running;
  const save = useMindSettings();
  const again = useWorkAgain();
  const details = useQuery(workDetailsQuery).data;
  // Paused as a whole is what the button above says already.
  const listed = jobs.filter(({ kind }) => kind !== 'mind');
  return <>
    <header className="flex min-h-12 items-center justify-between gap-3 border-b px-4 py-2">
      <h2 className="font-semibold text-sm">{t('work.title')}</h2>
      {running !== undefined && <Button size="sm" variant="ghost" className="-mr-2 h-8" disabled={save.isPending} onClick={() => save.mutate({ running: !running })}>
        {running ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}{t(running ? 'work.pauseAll' : 'work.resumeAll')}</Button>}
    </header>
    <div className="min-h-0 space-y-4 overflow-y-auto px-4 py-3">
      <Part title={t('work.now')}>
        {listed.length ? <ul className="space-y-3">{listed.map((job) => <Job key={job.id} job={job} close={close} />)}</ul>
          : <p className="text-muted-foreground">{running === false ? t('auto.phase.paused') : quiet(files)}</p>}
      </Part>
      {Boolean(details?.problems.length) && <Part title={`${t('work.failed')}: ${number(files?.unread ?? 0)}`} action={<Button asChild size="sm" variant="ghost" className="-mr-2 h-7 px-2"><Link to="/explorer/sources" onClick={close}>{t('work.failedAll')}</Link></Button>}>
        <ul className="space-y-1">{details!.problems.map(({ reason, n, again: some }) => <li key={reason} className="flex min-h-7 items-center gap-3">
          <span className="min-w-0 flex-1">{why(reason)}</span><span className="tabular-nums">{number(n)}</span>
          {some > 0 && !FINAL.includes(reason) && <Button size="sm" variant="outline" className="h-7 px-2" aria-label={`${t('work.retry')}: ${why(reason)}`} disabled={again.isPending} onClick={() => again.mutate(reason)}>{t('work.retry')}</Button>}
        </li>)}</ul>
      </Part>}
      <Part title={t('work.ended')}>
        {details && !details.ended.length ? <p className="text-muted-foreground">{t('work.endedNone')}</p>
          : <ul className="space-y-0.5">{details?.ended.map((item) => <li key={item.id}><Done item={item} close={close} /></li>)}</ul>}
      </Part>
    </div>
  </>;
}

function Part({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <section aria-label={title} className="space-y-1.5 text-sm">
    <div className="flex min-h-7 items-center justify-between gap-2"><h3 className="font-medium text-muted-foreground text-xs">{title}</h3>{action}</div>
    {children}
  </section>;
}

const BUTTONS = { pause: Pause, resume: Play, stop: Square } as const;

function Job({ job, close }: { job: WorkJob; close: () => void }) {
  const { t, title, detail } = useWorkWords();
  const act = useWorkAction();
  const percent = percentDone(job);
  const name = title(job);
  const run = (action: WorkAction) => act.mutate({ id: job.id, action });
  const has = (action: WorkAction) => job.can?.includes(action);
  return <li className="flex items-start gap-2.5">
    <WorkIcon sign={job.state} percent={percent} className="mt-0.5" />
    <div className="min-w-0 flex-1 space-y-1">
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <p className="font-medium [overflow-wrap:anywhere]">{job.kind === 'read' ? <Link to="/explorer/sources/$sourceId" params={{ sourceId: job.id.slice('read:'.length) }} className="rounded-sm underline-offset-2 hover:underline" onClick={close}>{name}</Link> : name}</p>
          <p className={cn('tabular-nums', job.state === 'attention' ? 'text-destructive' : 'text-muted-foreground')}>{detail(job)}</p>
        </div>
        {(['pause', 'resume', 'stop'] as const).filter(has).map((action) => {
          const Icon = BUTTONS[action];
          return <Button key={action} size="icon" variant="ghost" className="-mt-1 size-7 shrink-0" title={t(`work.${action}`)} aria-label={`${t(`work.${action}`)}: ${name}`} disabled={act.isPending} onClick={() => run(action)}><Icon aria-hidden="true" /></Button>;
        })}
      </div>
      {percent !== undefined && job.state !== 'attention' && <Progress value={percent} aria-label={name} className="h-1.5" />}
      {job.kind === 'read' && job.state === 'working' && <Steps looked={job.total !== undefined} />}
      {job.current && <p className="truncate text-muted-foreground text-xs" title={job.current}>{job.current}</p>}
      <Meta job={job} />
      {(has('retry') || has('close')) && <div className="flex gap-2 pt-0.5">
        {has('retry') && <Button size="sm" variant="outline" className="h-7 px-2" aria-label={`${t('work.retry')}: ${name}`} disabled={act.isPending} onClick={() => run('retry')}>{t('work.retry')}</Button>}
        {has('close') && <Button size="sm" variant="ghost" className="h-7 px-2" aria-label={`${t('work.close')}: ${name}`} disabled={act.isPending} onClick={() => run('close')}>{t('work.close')}</Button>}
      </div>}
    </div>
  </li>;
}

/** The steps of a folder: it is looked through, read, and then its records are connected. */
function Steps({ looked }: { looked: boolean }) {
  const { t } = useWorkWords();
  const at = looked ? 1 : 0;
  return <ol className="flex flex-wrap gap-x-3 gap-y-0.5 text-muted-foreground text-xs">
    {([t('read.step.look'), t('read.step.read'), t('read.step.link')]).map((name, index) => <li key={name} aria-current={index === at ? 'step' : undefined} className={cn('flex items-center gap-1', index === at && 'font-medium text-foreground')}>
      {index < at && <Check aria-hidden="true" className="size-3 text-success" />}{name}</li>)}
  </ol>;
}

/** The model, how long it has been at it and what it has cost. */
function Meta({ job: { model, startedAt, costUsd, unpriced, state } }: { job: WorkJob }) {
  const { t, language } = useWorkWords();
  const now = useSeconds(startedAt !== undefined && state === 'working');
  // Two figures are enough for an amount this small.
  const amount = usd(Number((costUsd ?? 0).toPrecision(2)), language);
  const cost = unpriced ? costUsd ? t('work.costAtLeast', { amount }) : t('work.costUnknown') : costUsd ? t('work.cost', { amount }) : undefined;
  const parts = [model, startedAt !== undefined && state === 'working' && t('work.takes', { time: clock(now - startedAt) }), cost].filter(Boolean);
  return parts.length > 0 && <p className="text-muted-foreground text-xs tabular-nums [overflow-wrap:anywhere]">{parts.join(' · ')}</p>;
}

function useSeconds(on: boolean) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

/** One line, which leads to what came of it. */
function Done({ item, close }: { item: Ended; close: () => void }) {
  const { t } = useWorkWords();
  const { number } = useImportWords();
  const { kind, name = '', added, updated, count, found, source } = item;
  const says = [added && t('work.end.added', { n: number(added) }), updated && t('work.end.updated', { n: number(updated) }),
    count !== undefined && t(count === 1 ? 'work.end.countOne' : 'work.end.count', { n: number(count) }), found !== undefined && t('work.end.found', { n: number(found) })].filter(Boolean).join(', ');
  const inside = <>
    <WorkIcon sign="done" className="mt-0.5" />
    <span className="min-w-0 flex-1"><span className="[overflow-wrap:anywhere]">{t(`work.end.${kind}`, { name })}</span>{says && <span className="block text-muted-foreground text-xs tabular-nums">{says}</span>}</span>
    <DateText value={item.at} clock="minutes" className="shrink-0 text-muted-foreground text-xs" />
  </>;
  const row = '-mx-2 flex items-start gap-2.5 rounded-md px-2 py-1 hover:bg-accent';
  if (kind === 'read') return <Link to="/explorer/sources/$sourceId" params={{ sourceId: source! }} className={row} onClick={close}>{inside}</Link>;
  if (kind === 'connect') return <Link to="/graph" search={{ view: 'links', review: 'connect' }} className={row} onClick={close}>{inside}</Link>;
  return kind === 'summary' ? <Link to="/home" className={row} onClick={close}>{inside}</Link> : <Link to="/explorer/activity" search={{ review: true }} className={row} onClick={close}>{inside}</Link>;
}
