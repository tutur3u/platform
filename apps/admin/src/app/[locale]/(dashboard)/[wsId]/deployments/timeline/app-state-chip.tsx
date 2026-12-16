'use client';

import type { TimelineAppState } from '@tuturuuu/internal-api/infrastructure';
import {
  Check,
  CircleDashed,
  Hourglass,
  LoaderCircle,
  type LucideIcon,
  SkipForward,
  Upload,
  X,
} from '@tuturuuu/icons';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { STATE_TONE, type StateTone } from './timeline-model';

const TONE: Record<StateTone, string> = {
  success: 'border-success/20 bg-success/10 text-success',
  info: 'border-info/20 bg-info/10 text-info',
  warning: 'border-warning/20 bg-warning/10 text-warning',
  danger: 'border-destructive/20 bg-destructive/10 text-destructive',
  muted: 'border-border bg-secondary text-muted-foreground',
};

const ICON: Record<TimelineAppState, LucideIcon> = {
  live: Check,
  deployed: Upload,
  promoting: Upload,
  building: LoaderCircle,
  queued: CircleDashed,
  waiting: Hourglass,
  failed: X,
  skipped: SkipForward,
};

/**
 * One app's state as an icon and a word, so colour is never the only signal.
 * Only an in-flight build spins, and only when motion is allowed.
 */
export function AppStateChip({
  state,
  label,
  children,
  className,
}: {
  state: TimelineAppState;
  /** App name shown before the state word. */
  label?: string;
  /** Extra text after the state word, such as a timer. */
  children?: ReactNode;
  className?: string;
}) {
  const t = useTranslations('deployments.timeline.states');
  const Icon = ICON[state];
  return (
    <span
      className={cn(
        'inline-flex h-6 max-w-full shrink-0 items-center gap-1.5 rounded-full border px-2 font-medium text-xs',
        TONE[STATE_TONE[state]],
        className
      )}
    >
      <Icon
        aria-hidden
        className={cn(
          'size-3 shrink-0',
          state === 'building' && 'motion-safe:animate-spin'
        )}
      />
      {label && <span className="truncate text-foreground">{label}</span>}
      <span className="whitespace-nowrap">{t(state)}</span>
      {children}
    </span>
  );
}
