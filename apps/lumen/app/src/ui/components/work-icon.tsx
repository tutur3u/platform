import { Circle, CircleAlert, CircleCheck, CirclePause, Clock } from '@tuturuuu/icons/lucide';
import { cn } from '@tuturuuu/utils/format';
import type { Sign } from '../lib/work-view';
import { JobRing } from './model-job';

const ICONS = { attention: CircleAlert, waiting: Clock, paused: CirclePause, done: CircleCheck, idle: Circle } as const;
const TONES: Record<Sign, string> = { working: 'text-primary', attention: 'text-destructive', waiting: 'text-warning', paused: 'text-muted-foreground', done: 'text-success', idle: 'text-muted-foreground' };

/** A state as its own icon. While work goes on, a circle fills, or turns when nobody knows how much there is. */
export function WorkIcon({ sign, percent, className }: { sign: Sign; percent?: number; className?: string }) {
  const Icon = sign === 'working' ? null : ICONS[sign];
  return <span className={cn('inline-flex shrink-0 justify-self-center', TONES[sign], className)} data-work={sign}>
    {Icon ? <Icon aria-hidden="true" className="size-4" /> : <JobRing percent={percent} />}
  </span>;
}
