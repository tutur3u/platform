'use client';

import { Pause, Play, RotateCcw } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import {
  formatSlidesTimer,
  type SlidesTimerState,
} from './presenter-timer-state';
import type { SlidesPresenterTimerLabels } from './types';

export interface SlidesPresenterTimerProps {
  state: SlidesTimerState;
  elapsedMs: number;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onReset: () => void;
  labels: SlidesPresenterTimerLabels;
  className?: string;
}

/**
 * Controlled elapsed-time display. Pair with `useSlidesPresenterTimer` for
 * local state, or pass shared state from a synced session.
 */
export function SlidesPresenterTimer({
  state,
  elapsedMs,
  onStart,
  onPause,
  onResume,
  onReset,
  labels,
  className,
}: SlidesPresenterTimerProps) {
  const primary = primaryAction(state, labels, { onStart, onPause, onResume });
  const PrimaryIcon = primary.icon;

  return (
    <div
      role="group"
      aria-label={labels.label}
      className={cn('flex items-center gap-2', className)}
    >
      {/* The clock is not a live region: announcing every second is noise. */}
      <time
        dateTime={`PT${Math.floor(elapsedMs / 1000)}S`}
        className="min-w-16 font-semibold text-2xl tabular-nums tracking-tight"
      >
        {formatSlidesTimer(elapsedMs)}
      </time>
      <Button
        type="button"
        size="icon"
        variant="secondary"
        aria-label={primary.label}
        onClick={primary.onClick}
      >
        <PrimaryIcon className="size-4" />
      </Button>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        aria-label={labels.reset}
        onClick={onReset}
        disabled={state.kind === 'idle'}
      >
        <RotateCcw className="size-4" />
      </Button>
    </div>
  );
}

function primaryAction(
  state: SlidesTimerState,
  labels: SlidesPresenterTimerLabels,
  handlers: Pick<SlidesPresenterTimerProps, 'onStart' | 'onPause' | 'onResume'>
) {
  switch (state.kind) {
    case 'idle':
      return { label: labels.start, icon: Play, onClick: handlers.onStart };
    case 'running':
      return { label: labels.pause, icon: Pause, onClick: handlers.onPause };
    case 'paused':
      return { label: labels.resume, icon: Play, onClick: handlers.onResume };
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}
