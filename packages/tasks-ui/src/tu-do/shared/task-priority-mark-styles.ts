import type { Task } from '@tuturuuu/types/primitives/Task';

const PRIORITY_MARK_TONES: Record<NonNullable<Task['priority']>, string> = {
  critical: 'border-dynamic-red/50 bg-dynamic-red/20 text-dynamic-red',
  high: 'border-dynamic-orange/30 bg-dynamic-orange/10 text-dynamic-orange',
  normal: 'border-dynamic-yellow/30 bg-dynamic-yellow/10 text-dynamic-yellow',
  low: 'border-dynamic-blue/30 bg-dynamic-blue/10 text-dynamic-blue',
};

/** Inline with title text: same size at any font size, centred on the line. */
export function getTaskPriorityMarkClassName(
  priority: NonNullable<Task['priority']>
) {
  return `mr-1 inline-flex size-4 shrink-0 items-center justify-center rounded-sm border align-middle ${PRIORITY_MARK_TONES[priority]}`;
}
