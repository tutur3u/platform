import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Pause, Play, RefreshCw } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@tuturuuu/ui/dialog';
import { cn } from '@tuturuuu/utils/format';
import { WorkIcon } from '../../components/work-icon';
import { useI18n } from '../../i18n';
import { WAITING, waitingTotal } from '../../improve-api';
import { softens } from '../../lib/list-motion';
import { percentDone } from '../../lib/work-view';
import { mindStatusQuery, useMindAction, useMindSettings } from '../../mind-api';
import type { ImproveSummary } from '../../../mind/types';
import { useWork, useWorkWords } from '../../work-api';
import { StatusView } from './status';
import { useShortDates } from './values';
import { WayTo } from './way-to';

/** Whether Autopilot runs, when it last did and what waits, with Pause and Run now one click away. It is equally wide whatever it says, also before it knows. */
export function StatusStrip({ summary, open, onOpenChange }: { summary?: ImproveSummary; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useI18n();
  const dates = useShortDates();
  const status = useQuery(mindStatusQuery).data;
  const action = useMindAction();
  const save = useMindSettings();
  const { files, first, sign } = useWork();
  const { says, brief, quiet } = useWorkWords();
  const { phase = 'idle', lastPass, nextPassAt, preparing } = status ?? {};
  // Files are counted as the circle and the page of an import count them. A pass that goes on after a stop knows only the rest.
  const { done = 0, total = 0 } = phase === 'reading' && first?.kind === 'read' && first.total ? first : status ?? {};
  const running = status?.settings.running ?? true;
  const busy = phase !== 'idle' && phase !== 'paused';
  const last = lastPass && t('ex.last', { time: dates.moment(lastPass.at) });
  const next = nextPassAt && nextPassAt > Date.now() && t('ex.next', { time: dates.moment(nextPassAt) });
  const readies = preparing && phase === 'reading';
  const beside = busy ? !readies && total > 0 && t('auto.progress', { done, total }) : last;
  // Never up to date while something waits, or while files could not be read.
  const now = readies ? t('seeing.preparing') : phase === 'idle' ? first ? says(first) : quiet(files) : t(`auto.phase.${phase}`);
  // The strip is narrow, so a reason that needs the person is short there. The dialog and the pointer's hint say all of it.
  const short = phase === 'idle' && first ? brief(first) : { now };
  const icon = <WorkIcon sign={busy ? 'working' : phase === 'paused' ? 'paused' : sign} percent={busy && total ? percentDone({ done, total }) : first && percentDone(first)} />;
  const count = summary ? waitingTotal(summary) : 0;
  return (
    <div role="group" aria-label={t('nav.autopilot')} data-segments="outline" className="flex min-w-0 items-center bg-card max-sm:w-full">
      <button type="button" disabled={!status} onClick={() => onOpenChange(true)} aria-haspopup="dialog" title={status && [now, beside, !busy && next, t('ex.details')].filter(Boolean).join(' · ')}
        className="flex h-8 min-w-0 flex-1 items-center gap-2 px-2.5 text-left text-sm hover:bg-accent sm:w-52 sm:flex-none xl:w-104">
        {!status ? <Skeleton aria-hidden="true" className="h-4 w-24" /> : <>
          {icon}
          <span className="truncate xl:max-w-64 xl:shrink-0"><span className="sr-only">{t('nav.autopilot')}: </span>{short.now}</span>
          {(short.next || beside) && <span className="hidden truncate text-muted-foreground tabular-nums xl:inline">{short.next ?? beside}</span>}
          {count > 0 && <span ref={softens} className={cn('ml-auto shrink-0 rounded-md bg-secondary px-1.5 py-0.5 font-medium text-xs tabular-nums', short.next && 'sm:max-xl:hidden')}>{t('improve.strip', { n: count })}</span>}
        </>}
      </button>
      <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-border" />
      <Button size="sm" variant="ghost" className="h-8 shrink-0 px-2 lg:w-28" disabled={!status || save.isPending} title={t(running ? 'auto.pause' : 'auto.resume')} aria-label={t(running ? 'auto.pause' : 'auto.resume')}
        onClick={() => save.mutate({ running: !running })}>
        {running ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}<span className="hidden lg:inline">{t(running ? 'auto.pause' : 'auto.resume')}</span>
      </Button>
      <Button size="sm" variant="ghost" className="h-8 shrink-0 px-2" disabled={!status || action.isPending || busy} title={t('auto.run')} aria-label={t('auto.run')} onClick={() => action.mutate({ path: 'run' })}>
        <RefreshCw aria-hidden="true" className={busy ? 'motion-safe:animate-spin' : undefined} /><span className="hidden lg:inline">{t('auto.run')}</span>
      </Button>
      <Dialog open={open && Boolean(status)} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogTitle className="flex items-center gap-2">{icon}{t('nav.autopilot')}: {now}</DialogTitle>
          <DialogDescription>{t('auto.lead')}</DialogDescription>
          {count > 0 && summary && (
            <ul aria-label={t('improve.waiting')} className="divide-y rounded-lg border">
              {WAITING.filter((kind) => summary.waiting[kind]).map((kind) => <li key={kind}>
                <WayTo kind={kind} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm hover:bg-accent">
                  <span>{t(`improve.${kind}`)}: <span className="tabular-nums">{summary.waiting[kind]}</span></span><ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                </WayTo></li>)}
            </ul>
          )}
          <StatusView />
        </DialogContent>
      </Dialog>
    </div>
  );
}
