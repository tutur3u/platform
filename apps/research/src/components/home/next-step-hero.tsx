import { Link } from '@tanstack/react-router';
import { ArrowRight, CircleCheckBig, Video } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Card } from '@tuturuuu/ui/card';
import { useCopy } from '../../i18n';
import type { NextStep } from '../../lib/view-model';
import { TASK_ROUTES } from '../../navigation';

type Params = { locale: string; wsId: string; projectId: string };

/** The one loud thing on Home: the next step, with a time estimate. */
export function NextStepHero({
  step,
  params,
}: {
  step: NextStep;
  params: Params;
}) {
  const { m, f } = useCopy();
  const copy = m.home.next;
  const content = (() => {
    switch (step.kind) {
      case 'add-data':
        return {
          title: copy.add_title,
          description: f(copy.add_description, { minutes: step.minutes }),
          action: copy.add_action,
          to: TASK_ROUTES.add,
        };
      case 'wait':
        return {
          title: copy.wait_title,
          description: f(copy.wait_description, { minutes: step.minutes }),
          action: copy.wait_action,
          to: TASK_ROUTES.add,
        };
      case 'review':
        return {
          title: f(copy.review_title, { count: step.count }),
          description: f(copy.review_description, { minutes: step.minutes }),
          action: copy.review_action,
          to: TASK_ROUTES.review,
        };
      case 'explore':
        return {
          title: f(copy.explore_title, { count: step.count }),
          description: f(copy.explore_description, { minutes: step.minutes }),
          action: copy.explore_action,
          to: TASK_ROUTES.explore,
        };
      default: {
        const unreachable: never = step;
        return unreachable;
      }
    }
  })();

  return (
    <Card className="flex flex-col gap-4 p-5 sm:flex-row sm:flex-wrap sm:items-center">
      <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-warning/10 text-warning">
        <CircleCheckBig aria-hidden className="size-5.5" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 sm:min-w-52">
        <p className="font-semibold text-muted-foreground text-xs uppercase tracking-wide">
          {m.home.next_step}
        </p>
        <h2 className="font-bold text-lg leading-6">{content.title}</h2>
        <p className="text-muted-foreground text-sm">{content.description}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {step.kind === 'review' ? (
          <Button asChild variant="outline">
            <Link to={TASK_ROUTES.sessions} params={params}>
              <Video aria-hidden />
              {copy.review_together}
            </Link>
          </Button>
        ) : null}
        <Button asChild>
          <Link to={content.to} params={params}>
            {content.action}
            <ArrowRight aria-hidden />
          </Link>
        </Button>
      </div>
    </Card>
  );
}
