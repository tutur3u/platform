import { Link } from '@tanstack/react-router';
import { ArrowRight } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Card } from '@tuturuuu/ui/card';
import { useCopy } from '../../i18n';
import type { IdeaStrength, ProjectIdea } from '../../lib/view-model';
import { TASK_ROUTES } from '../../navigation';

const STRENGTH_VARIANT = {
  strong: 'success',
  possible: 'warning',
  gap: 'secondary',
} as const satisfies Record<IdeaStrength, 'success' | 'warning' | 'secondary'>;

export function IdeasCard({
  ideas,
  total,
  params,
}: {
  ideas: ProjectIdea[];
  total: number;
  params: { locale: string; wsId: string; projectId: string };
}) {
  const { m, f } = useCopy();
  return (
    <Card className="flex flex-col gap-2 p-5">
      <div className="flex items-center gap-2">
        <h2 className="flex-1 font-semibold text-base tracking-tight">
          {m.home.ideas_title}
        </h2>
        {total > 0 ? (
          <Button asChild size="xs" variant="ghost">
            <Link to={TASK_ROUTES.explore} params={params}>
              {f(m.home.see_all, { count: total })}
              <ArrowRight aria-hidden />
            </Link>
          </Button>
        ) : null}
      </div>
      {ideas.length === 0 ? (
        <p className="text-muted-foreground text-sm">{m.home.ideas_empty}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border/70">
          {ideas.map((idea) => (
            <li key={idea.id} className="flex items-center gap-2.5 py-2">
              <div className="flex min-w-0 flex-1 flex-col">
                <p className="truncate font-bold text-sm">{idea.title}</p>
                <p className="truncate text-muted-foreground text-sm">
                  {idea.detail}
                </p>
              </div>
              <Badge size="sm" variant={STRENGTH_VARIANT[idea.strength]}>
                {m.home.idea_strength[idea.strength]}
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
