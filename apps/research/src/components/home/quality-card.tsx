import { Link } from '@tanstack/react-router';
import { ArrowRight, TrendingDown, TrendingUp } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Card } from '@tuturuuu/ui/card';
import { Progress } from '@tuturuuu/ui/progress';
import { useCopy } from '../../i18n';
import type { ProjectQuality } from '../../lib/view-model';
import { TASK_ROUTES } from '../../navigation';

/** "How good is Lumen": accuracy written as N in 100, never as F1. */
export function QualityCard({
  quality,
  params,
}: {
  quality: ProjectQuality | null;
  params: { locale: string; wsId: string; projectId: string };
}) {
  const { m, locale } = useCopy();
  const number = new Intl.NumberFormat(locale);
  const change = quality?.weeklyChange ?? null;
  return (
    <Card className="flex flex-col gap-3 p-5">
      <div className="flex items-center gap-2">
        <h2 className="flex-1 font-semibold text-base tracking-tight">
          {m.home.quality_title}
        </h2>
        {quality ? (
          <Button asChild size="xs" variant="ghost">
            <Link to={TASK_ROUTES.quality} params={params}>
              {m.home.details}
              <ArrowRight aria-hidden />
            </Link>
          </Button>
        ) : null}
      </div>
      {quality ? (
        <>
          <div className="flex flex-col gap-1">
            <p className="text-muted-foreground text-sm">
              {m.home.facts_right}
            </p>
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-bold text-3xl tabular-nums">
                {number.format(quality.rightPer100)}
              </span>
              <span className="text-muted-foreground text-sm">
                {m.home.per_100}
              </span>
              {change !== null && change !== 0 ? (
                <span
                  className={
                    change > 0
                      ? 'inline-flex items-center gap-1 font-semibold text-sm text-success'
                      : 'inline-flex items-center gap-1 font-semibold text-destructive text-sm'
                  }
                >
                  {change > 0 ? (
                    <TrendingUp aria-hidden className="size-4" />
                  ) : (
                    <TrendingDown aria-hidden className="size-4" />
                  )}
                  {number.format(Math.abs(change))}
                  <span className="font-normal text-muted-foreground">
                    {m.home.this_week}
                  </span>
                </span>
              ) : null}
            </p>
          </div>
          <Progress
            value={quality.rightPer100}
            max={100}
            aria-label={m.home.quality_label}
          />
          {quality.weakestNote ? (
            <p className="text-muted-foreground text-sm">
              {quality.weakestNote}
            </p>
          ) : null}
        </>
      ) : (
        <p className="text-muted-foreground text-sm">{m.home.quality_empty}</p>
      )}
    </Card>
  );
}
