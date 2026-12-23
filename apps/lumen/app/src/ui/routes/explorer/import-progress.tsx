import { Check } from '@tuturuuu/icons/lucide';
import { cn } from '@tuturuuu/utils/format';
import type { ReactNode } from 'react';
import type { ImportReport } from '../../../mind/import-report';
import type { ImportState } from '../../../mind/import-states';
import { counted } from '../../lib/counted';
import { Card, ReadBar, TONES, useImportWords } from './import-parts';
import { Dot } from './status';

type Step = 'done' | 'now' | 'next';

/** What Lumen does with the source right now: its three steps, and how far reading is. */
export function ImportProgress({ report, linking, onShow }: { report: ImportReport; linking: boolean; onShow: (state: ImportState) => void }) {
  const { t, number, files: words, folders } = useImportWords();
  const { look, files, state } = report;
  const waiting = files.waiting ?? 0;
  const read = files.done + files.skipped + files.failed;
  const total = read + waiting;
  const begun = Boolean(look?.complete);
  const looking = look && (look.complete ? t('read.looked', { folders: folders(look.folders), files: words(look.files) })
    : t('read.looking', { folders: folders(look.folders), files: words(look.files) }));
  const percent = total ? waiting ? Math.min(99, Math.floor(read / total * 100)) : 100 : 0;
  const minutes = report.perMinute && waiting ? Math.round(waiting / report.perMinute) : null;
  return (
    <Card title={t('read.now')}>
      <ol className="grid gap-4 sm:grid-cols-3">
        <StepLine step={begun ? 'done' : 'now'} name={t('read.step.look')}>{looking ?? (report.after ? t('read.turn', { name: report.after }) : t('read.soon'))}</StepLine>
        <StepLine step={!begun ? 'next' : linking ? 'done' : 'now'} name={t('read.step.read')}>
          {begun && (state === 'waiting' && report.after ? t('read.turn', { name: report.after }) : t('read.of', { done: number(read), total: number(total) }))}
        </StepLine>
        <StepLine step={linking ? 'now' : 'next'} name={t('read.step.link')}>{t(linking ? 'read.linking' : 'read.later')}</StepLine>
      </ol>
      {begun && total > 0 && <div className="mt-5 space-y-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p className="font-semibold text-2xl tabular-nums">{t('read.percent', { n: percent })}</p>
          {minutes !== null && <p className="text-muted-foreground text-sm tabular-nums">{minutes < 1 ? t('read.leftSoon') : t(counted('read.left', minutes), { n: number(minutes), speed: number(report.perMinute!) })}</p>}
        </div>
        {/* Said every tenth, not with every file. */}
        <p role="status" className="sr-only">{t('read.percent', { n: Math.floor(percent / 10) * 10 })}</p>
        <ReadBar thick parts={{ done: files.done, skipped: files.skipped, failed: files.failed, waiting }} />
        <ReadLegend report={report} onShow={onShow} />
        {report.current && <p className="flex min-w-0 gap-1.5 border-t pt-3 text-sm"><span className="shrink-0 text-muted-foreground">{t('read.current')}</span><span className="truncate" title={report.current}>{report.current}</span></p>}
      </div>}
    </Card>
  );
}

function StepLine({ step, name, children }: { step: Step; name: string; children: ReactNode }) {
  return (
    <li className="flex min-w-0 items-start gap-2.5" aria-current={step === 'now' ? 'step' : undefined}>
      <span className={cn('mt-0.5 grid size-5 shrink-0 place-content-center rounded-full', step === 'done' ? 'bg-primary text-primary-foreground' : 'border-2', step === 'now' && 'border-ring')}>
        {step === 'done' ? <Check aria-hidden="true" className="size-3" /> : step === 'now' && <Dot color="var(--chart-1)" />}
      </span>
      <div className="min-w-0 text-sm">
        <p className={cn('font-medium', step === 'next' && 'text-muted-foreground')}>{name}</p>
        <p className="text-muted-foreground tabular-nums">{children}</p>
      </div>
    </li>
  );
}

/** What each colour means, with its number. Each opens the files it counts. */
export function ReadLegend({ report, onShow }: { report: ImportReport; onShow: (state: ImportState) => void }) {
  const { number, state } = useImportWords();
  const { files } = report;
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1">
      {(['done', 'skipped', 'failed', 'waiting'] as const).filter((item) => files[item] || item === 'done').map((item) => <li key={item}>
        <button type="button" className="flex min-h-6 items-center gap-1.5 rounded-sm text-sm underline-offset-2 hover:underline" onClick={() => onShow(item)}>
          <Dot color={TONES[item]} />{state(item)} <span className="font-medium tabular-nums">{number(files[item] ?? 0)}</span>
        </button>
      </li>)}
    </ul>
  );
}
