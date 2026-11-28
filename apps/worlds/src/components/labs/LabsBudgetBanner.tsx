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

  return (
    <section
      aria-label={copy.budgetLabel}
      data-fence={fence.state}
      className="space-y-3 rounded-lg border border-border bg-card p-4"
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
          <span className="font-medium tabular-nums">
            {formatNumber(locale, budget.ticksUsed)} /{' '}
            {formatNumber(locale, budget.tickBudget)}
          </span>
        </p>
        {budget.llmSpend && (
          <p className="text-sm">
            <span className="text-muted-foreground">{copy.llmSpend}</span>{' '}
            <span className="font-medium tabular-nums">
              {budget.llmSpend.used.toFixed(2)} /{' '}
              {budget.llmSpend.cap.toFixed(2)}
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
        aria-valuetext={`${readout.percent}%`}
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
      {tripped ? (
        <div role="alert" className="space-y-1">
          <p className="font-medium text-destructive text-sm">
            {copy.fenceTripped}
          </p>
          <p className="text-muted-foreground text-sm">
            {copy[fenceReason[fence.reason]]} {copy.fenceHolds}
          </p>
        </div>
      ) : (
        readout.nearLimit && (
          <p role="status" className="text-sm text-warning">
            {copy.budgetNearLimit}
          </p>
        )
      )}
    </section>
  );
}
