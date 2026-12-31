import { Check } from '@tuturuuu/icons/lucide';
import { cn } from '@tuturuuu/utils/format';
import type { DayMark } from '../../../../../src/shared/habit-plan';

/** A day in a week or month: reached, begun, off or empty. What it means is said next to it. `tone` is the colour of the habit. */
export function Mark({ mark, tone }: { mark: DayMark; tone?: string }) {
  if (mark === 'reached')
    return (
      <span
        className={cn(
          'grid place-items-center',
          tone ? `size-6 rounded-lg ${tone}` : 'size-5 rounded-full bg-primary text-primary-foreground',
        )}
      >
        <Check aria-hidden="true" className="size-3.5" strokeWidth={2.5} />
      </span>
    );
  return (
    <span aria-hidden="true" className="grid size-5 place-items-center">
      {mark === 'begun' ? (
        tone ? (
          <span className={cn('grid size-6 content-end overflow-hidden rounded-lg border border-current', tone, 'bg-transparent')}>
            <span className="h-2.5 bg-current opacity-40" />
          </span>
        ) : (
          <span className="size-4 rounded-full border border-primary bg-linear-to-r from-primary from-50% to-transparent to-50%" />
        )
      ) : mark === 'off' ? (
        <span className="h-0.5 w-3 rounded-full bg-muted-foreground/60" />
      ) : tone ? (
        <span className="size-1.5 rounded-full bg-muted-foreground/50" />
      ) : (
        <span className="size-3 rounded-full border border-muted-foreground/40" />
      )}
    </span>
  );
}
