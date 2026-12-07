import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeft } from '@tuturuuu/icons';
import { useCallback } from 'react';
import en from '../../messages/en.json';
import vi from '../../messages/vi.json';
import { DayPlanSection } from '../components/day-plan/day-plan-section';
import type { Lang } from '../components/shared';
import {
  DAY_PLAN_ROUTE,
  type DayPlanState,
  dayPlanSignInHref,
} from '../day-plan/model';
import { ROUTE_PATHS } from '../seo';
import { RoadmapFrame, RoadmapPageMain } from './roadmap';

/**
 * The staff Day plan page (`/roadmap/day-plan`, `/roadmap/vi/day-plan`):
 * private and uncached, read from Tasks with the viewer's own session.
 */
export function DayPlanPage({
  lang,
  dayPlan,
  now,
}: {
  lang: Lang;
  dayPlan: DayPlanState;
  now: number;
}) {
  const navigate = useNavigate();
  const setLang = useCallback(
    (next: Lang) => {
      if (next !== lang)
        void navigate({ to: DAY_PLAN_ROUTE[next], resetScroll: false });
    },
    [lang, navigate]
  );
  const t = lang === 'en' ? en : vi;

  return (
    <RoadmapFrame
      lang={lang}
      navCompact
      onLocaleChange={setLang}
      signInHref={dayPlanSignInHref(lang)}
    >
      <RoadmapPageMain>
        <div className="grid gap-[var(--rm-space-4)]">
          <Link
            to={ROUTE_PATHS.roadmap[lang]}
            className="inline-flex w-fit items-center gap-1 font-semibold text-[length:var(--rm-text-sm)] text-[var(--rm-muted)] no-underline hover:text-[var(--rm-ink)]"
          >
            <ArrowLeft size={14} aria-hidden />
            {t.dayPlan.back}
          </Link>
          <DayPlanSection t={t} lang={lang} state={dayPlan} now={now} />
        </div>
      </RoadmapPageMain>
    </RoadmapFrame>
  );
}
