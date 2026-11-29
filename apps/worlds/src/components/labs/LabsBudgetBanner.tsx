import { Badge } from '@tuturuuu/ui/badge';
import {
  formatNumber,
  type LabsCopy,
  readBudget,
  type SimulationBudget,
  type SurfaceLocale,
} from './surface-copy.ts';

const statusLabel = {
  idle: 'statusIdle',
  running: 'statusRunning',
  paused: 'statusPaused',
  stopped: 'statusStopped',
} as const satisfies Record<SimulationBudget['status'], keyof LabsCopy>;

const fenceReason = {
  budget: 'fenceReasonBudget',
  manual: 'fenceReasonManual',
  error: 'fenceReasonError',
} as const satisfies Record<string, keyof LabsCopy>;

export function LabsBudgetBanner({
  copy,
  locale,
  budget,
}: {
  copy: LabsCopy;
  locale: SurfaceLocale;
  budget: SimulationBudget;
}) {
  const readout = readBudget(budget);
  const fence = budget.stopFence;
  const tripped = fence.state === 'tripped';
  const nearLimit = !tripped && readout.nearLimit;
  const ticks = `${formatNumber(locale, budget.ticksUsed)} / ${formatNumber(locale, budget.tickBudget)}`;
  const spend = new Intl.NumberFormat(locale === 'vi' ? 'vi-VN' : 'en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  return (
    <section
      aria-label={copy.budgetLabel}
      data-fence={fence.state}
      className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4"
    >
      <div className="flex flex-wrap items-center gap-3">
        <Badge
          variant={
            budget.status === 'running'
              ? 'success'
              : budget.status === 'stopped'
                ? 'destructive'
                : 'secondary'
          }
        >
          {copy[statusLabel[budget.status]]}
        </Badge>
        <p className="text-sm">
          <span className="text-muted-foreground">{copy.ticksUsed}</span>{' '}
          <span className="font-medium tabular-nums">{ticks}</span>
        </p>
        {budget.llmSpend && (
          <p className="text-sm">
            <span className="text-muted-foreground">{copy.llmSpend}</span>{' '}
            <span className="font-medium tabular-nums">
              {`${spend.format(budget.llmSpend.used)} / ${spend.format(budget.llmSpend.cap)}`}
            </span>
          </p>
        )}
        {!tripped && (
          <span className="text-muted-foreground text-xs">
            {copy.fenceArmed}
          </span>
        )}
      </div>
      <div
        role="meter"
        aria-label={copy.budgetLabel}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={readout.percent}
        aria-valuetext={`${ticks} (${readout.percent}%)`}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <div
          className={
            tripped || readout.exhausted
              ? 'h-full bg-destructive'
              : readout.nearLimit
                ? 'h-full bg-warning'
                : 'h-full bg-primary'
          }
          style={{ width: `${readout.percent}%` }}
        />
      </div>
      {fence.state === 'tripped' && (
        <div role="alert" className="space-y-1">
          <p className="font-medium text-destructive text-sm">
            {copy.fenceTripped}
          </p>
          <p className="text-muted-foreground text-sm">
            {copy[fenceReason[fence.reason]]} {copy.fenceHolds}
          </p>
        </div>
      )}
      {/* Stays mounted so crossing the limit is announced. */}
      <p
        role="status"
        className={nearLimit ? 'text-sm text-warning' : 'sr-only'}
      >
        {nearLimit ? copy.budgetNearLimit : ''}
      </p>
    </section>
  );
}
