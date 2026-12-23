import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronRight, Pause, Play, RefreshCw } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@tuturuuu/ui/dialog';
import { explorerSummaryQuery } from '../../explorer-api';
import { useI18n } from '../../i18n';
import { mindStatusQuery, useMindAction, useMindSettings } from '../../mind-api';
import { PhaseDot, StatusView } from './status';
import { useShortDates } from './values';

/** Whether Autopilot runs, when it last did and will again, and what waits, with Pause and Run now one click away. */
export function StatusStrip({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useI18n();
  const dates = useShortDates();
  const status = useQuery(mindStatusQuery).data;
  const waiting = useQuery(explorerSummaryQuery).data?.waiting;
  const action = useMindAction();
  const save = useMindSettings();
  if (!status) return null;
  const { phase, done, total, lastPass, nextPassAt, settings } = status;
  const running = settings.running;
  const busy = phase !== 'idle' && phase !== 'paused';
  const times = busy ? (total > 0 ? [t('auto.progress', { done, total })] : [])
    : [lastPass && t('ex.last', { time: dates.moment(lastPass.at) }), nextPassAt && nextPassAt > Date.now() && t('ex.next', { time: dates.moment(nextPassAt) })].filter(Boolean);
  const count = (waiting?.inputs ?? 0) + (waiting?.links ?? 0);
  return (
    <div role="group" aria-label={t('nav.autopilot')} data-segments="outline" className="flex min-w-0 items-center bg-card max-sm:w-full">
      <button type="button" onClick={() => onOpenChange(true)} aria-haspopup="dialog" title={t('ex.details')}
        className="flex h-8 min-w-0 flex-1 items-center gap-2 px-2.5 text-left text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <PhaseDot phase={phase} />
        <span className="truncate"><span className="sr-only">{t('nav.autopilot')}: </span>{t(`auto.phase.${phase}`)}</span>
        {times.length > 0 && <span className="hidden truncate text-muted-foreground tabular-nums xl:inline">{times.join(' · ')}</span>}
        {count > 0 && <span className="ml-auto shrink-0 rounded-md bg-secondary px-1.5 py-0.5 font-medium text-xs tabular-nums">{t('ex.waiting', { n: count })}</span>}
      </button>
      <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-border" />
      <Button size="sm" variant="ghost" className="h-8 shrink-0 px-2" disabled={save.isPending} title={t(running ? 'auto.pause' : 'auto.resume')} aria-label={t(running ? 'auto.pause' : 'auto.resume')}
        onClick={() => save.mutate({ running: !running })}>
        {running ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}<span className="hidden lg:inline">{t(running ? 'auto.pause' : 'auto.resume')}</span>
      </Button>
      <Button size="sm" variant="ghost" className="h-8 shrink-0 px-2" disabled={action.isPending || busy} title={t('auto.run')} aria-label={t('auto.run')} onClick={() => action.mutate({ path: 'run' })}>
        <RefreshCw aria-hidden="true" className={busy ? 'motion-safe:animate-spin' : undefined} /><span className="hidden lg:inline">{t('auto.run')}</span>
      </Button>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogTitle className="flex items-center gap-2"><PhaseDot phase={phase} />{t('nav.autopilot')}: {t(`auto.phase.${phase}`)}</DialogTitle>
          <DialogDescription>{t('auto.lead')}</DialogDescription>
          {count > 0 && waiting && (
            <ul aria-label={t('ex.waitingTitle')} className="divide-y rounded-lg border">
              {waiting.inputs > 0 && <Waiting to="inputs" label={t('ex.waitingInputs', { n: waiting.inputs })} />}
              {waiting.links > 0 && <Waiting to="links" label={t('ex.waitingLinks', { n: waiting.links })} />}
            </ul>
          )}
          <StatusView />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Waiting({ to, label }: { to: 'inputs' | 'links'; label: string }) {
  const className = 'flex items-center justify-between gap-3 px-3 py-2.5 text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  const inside = <><span>{label}</span><ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /></>;
  return <li>{to === 'inputs' ? <Link to="/explorer/sources" search={{ state: 'review' }} className={className}>{inside}</Link>
    : <Link to="/graph" search={{ view: 'links', review: 'connect' }} className={className}>{inside}</Link>}</li>;
}
