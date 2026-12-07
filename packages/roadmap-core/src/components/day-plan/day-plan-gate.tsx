import { Link } from '@tanstack/react-router';
import { ArrowRight, Lock } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { DAY_PLAN_ROUTE, dayPlanSignInHref } from '../../day-plan/model';
import { EmptyState } from '../empty-state';
import type { Lang, Messages } from '../shared';

export type DayPlanGateKind = 'locked' | 'signin' | 'forbidden';

/**
 * In place of the plan: on the public page a link to the staff page; on the
 * staff page a sign-in, or a refusal with a way to switch account.
 */
export function DayPlanGate({
  t,
  lang,
  kind,
}: {
  t: Messages['dayPlan'];
  lang: Lang;
  kind: DayPlanGateKind;
}) {
  const action = (
    <ArrowRight size={14} aria-hidden className="ms-1 inline-block" />
  );
  if (kind === 'locked')
    return (
      <EmptyState icon={<Lock size={18} />} title={t.lockedTitle}>
        <Button asChild size="sm">
          <Link to={DAY_PLAN_ROUTE[lang]}>
            {t.open}
            {action}
          </Link>
        </Button>
      </EmptyState>
    );
  return (
    <EmptyState
      icon={<Lock size={18} />}
      title={kind === 'signin' ? t.signInTitle : t.forbiddenTitle}
    >
      <Button
        asChild
        size="sm"
        variant={kind === 'signin' ? 'default' : 'outline'}
      >
        <a href={dayPlanSignInHref(lang)}>
          {kind === 'signin' ? t.signIn : t.switchAccount}
          {action}
        </a>
      </Button>
    </EmptyState>
  );
}
