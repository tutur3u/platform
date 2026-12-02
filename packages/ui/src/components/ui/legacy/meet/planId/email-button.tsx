import { Mail } from '@tuturuuu/icons';
import type { MeetTogetherPlan } from '@tuturuuu/types/primitives/MeetTogetherPlan';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { buildPlanInviteMailto } from './plan-invite-mailto';

export default function EmailButton({
  url,
  plan,
}: {
  url: string;
  plan: MeetTogetherPlan;
}) {
  const t = useTranslations();
  const label = t('meet-together-plan-details.send_email');
  const name = plan.name || t('meet-together-plan-details.untitled_meeting');
  const href = buildPlanInviteMailto({
    subject: `${t('common.meet-together')}: ${name}`,
    lines: [
      `${t('meet-together-plan-details.mail_p1')},`,
      `${t('meet-together-plan-details.mail_p2')} "${name}".`,
      `${t('meet-together-plan-details.mail_p3')} ${url} ${t('meet-together-plan-details.mail_p4')}.`,
      `${t('meet-together-plan-details.mail_p5')}!`,
    ],
  });

  if (!url) return null;

  return (
    <Button variant="outline" asChild>
      <a href={href} aria-label={label}>
        <Mail />
        <span className="hidden sm:inline">{label}</span>
      </a>
    </Button>
  );
}
