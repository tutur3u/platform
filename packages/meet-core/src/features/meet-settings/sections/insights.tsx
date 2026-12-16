'use client';

import {
  SettingsSection,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { useTranslations } from 'next-intl';
import { useMiraAudience } from '../../live-assistant/use-mira-audience';
import { MeetingInsights } from '../../meeting-analytics/meeting-insights';
import type { MeetSettingsSurface } from '../surface';

/** A report for the host, co-hosts and the workspace owner. */
export function InsightsPage({
  meeting,
  call,
  workspace,
  account,
}: MeetSettingsSurface) {
  const t = useTranslations('meet.settings');
  const admin =
    meeting?.host === true || call?.room.state.classRole === 'cohost';
  // Guests without an account never own the workspace, so none of them ask.
  const { owner } = useMiraAudience(
    account && meeting && !admin ? workspace?.id : undefined
  );
  if (meeting && (admin || owner))
    return <MeetingInsights meetingId={meeting.id} />;
  return (
    <SettingsSection>
      <SettingsSectionMessage>
        {t(meeting ? 'host_only_report' : 'insights_no_meeting')}
      </SettingsSectionMessage>
    </SettingsSection>
  );
}
