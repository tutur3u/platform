import { Check } from '@tuturuuu/icons';
import { Card } from '@tuturuuu/ui/card';
import { cn } from '@tuturuuu/utils/format';
import { useCopy } from '../../i18n';
import type { JourneyState, ProjectHomeViewModel } from '../../lib/view-model';

const STATE_TONE: Record<JourneyState, string> = {
  done: 'bg-success/10 text-success',
  now: 'bg-info/10 text-info',
  you: 'bg-warning/10 text-warning',
  todo: 'bg-muted text-muted-foreground',
};

/** The pipeline as four plain steps that say where you come in. */
export function Journey({
  journey,
}: {
  journey: ProjectHomeViewModel['journey'];
}) {
  const { m, f } = useCopy();
  const copy = m.home.journey;
  const steps = [
    {
      key: 'add',
      state: journey.add.state,
      title: copy.add_title,
      detail:
        journey.add.files > 0
          ? f(copy.add_detail, { count: journey.add.files })
          : copy.add_detail_none,
    },
    {
      key: 'read',
      state: journey.read.state,
      title: copy.read_title,
      detail:
        journey.read.state === 'now'
          ? f(copy.read_detail, {
              percent: journey.read.percent,
              minutes: journey.read.minutesLeft ?? 1,
            })
          : journey.read.state === 'done'
            ? copy.read_detail_done
            : copy.read_detail_idle,
    },
    {
      key: 'check',
      state: journey.check.state,
      title: copy.check_title,
      detail:
        journey.check.waiting > 0
          ? f(copy.check_detail, { count: journey.check.waiting })
          : copy.check_detail_none,
    },
    {
      key: 'explore',
      state: journey.explore.state,
      title: copy.explore_title,
      detail:
        journey.explore.ideas > 0
          ? f(copy.explore_detail, { count: journey.explore.ideas })
          : copy.explore_detail_none,
    },
  ] as const;

  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="flex flex-col gap-0.5">
        <h2 className="font-semibold text-base tracking-tight">{copy.title}</h2>
        <p className="text-muted-foreground text-sm">{copy.description}</p>
      </div>
      <ol className="grid grid-cols-1 gap-4 sm:grid-cols-4 sm:gap-2">
        {steps.map((step, index) => (
          <li key={step.key} className="flex min-w-0 flex-col gap-2">
            <div className="flex items-center gap-1.5">
              <span
                className={cn(
                  'grid size-7 shrink-0 place-items-center rounded-full font-extrabold text-sm',
                  STATE_TONE[step.state]
                )}
              >
                {step.state === 'done' ? (
                  <Check aria-hidden className="size-3.5" />
                ) : (
                  index + 1
                )}
                <span className="sr-only">{copy.state[step.state]}</span>
              </span>
              {index < steps.length - 1 ? (
                <span
                  aria-hidden
                  className={cn(
                    'hidden h-0.5 flex-1 rounded-full sm:block',
                    step.state === 'done' ? 'bg-success' : 'bg-border'
                  )}
                />
              ) : null}
            </div>
            <p className="font-bold text-sm">{step.title}</p>
            <p className="text-muted-foreground text-sm">{step.detail}</p>
          </li>
        ))}
      </ol>
    </Card>
  );
}
