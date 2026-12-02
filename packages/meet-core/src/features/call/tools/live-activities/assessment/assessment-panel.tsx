'use client';

import { CheckSquare } from '@tuturuuu/icons';
import { useTranslations } from 'next-intl';
import { useActivityStop } from '../../../stage-layout/activity-stop';
import { ActivityNotice, useActivity } from '../activity-kit';
import { liveActivitiesRoom } from '../activities-store';
import type { MeetToolPanelProps } from '../meet-tool';
import { LiveActivityPanelFrame } from '../panel-frame';
import { AssessmentBuilder } from './assessment-builder';
import { draftItems } from './assessment-draft';
import { AssessmentHost } from './assessment-host';
import { AssessmentParticipant } from './assessment-participant';
import { AssessmentParticipantPreview } from './assessment-participant-preview';
import { closeAnswersAndConfirm } from './close-answers';

/**
 * A room-shared check for understanding. Hosts and co-hosts write the
 * questions, open them, read and grade answers and release results; everyone
 * else answers and later sees only their own result.
 */
export function AssessmentPanel({ onClose }: MeetToolPanelProps) {
  const activity = useActivity();
  const t = useTranslations('meet.call.live_activities.assessment');
  const { assessment } = activity.snapshot;
  const answers = activity.host?.assessment.answers ?? {};
  const saved = draftItems(assessment.items, answers);
  // Stop and close for everyone closes answers on the open attempt first and
  // waits for the room to confirm it.
  useActivityStop(activity.canManage && assessment.status === 'open', () =>
    closeAnswersAndConfirm(
      liveActivitiesRoom(activity.meetingId),
      assessment.attemptId
    )
  );

  return (
    <LiveActivityPanelFrame
      title={t('title')}
      icon={CheckSquare}
      subtitle={t(`status_${assessment.status}`)}
      onClose={onClose}
    >
      {!activity.canManage ? (
        <AssessmentParticipant activity={activity} />
      ) : assessment.status === 'draft' ? (
        <AssessmentBuilder
          saved={saved}
          attemptId={assessment.attemptId}
          send={activity.send}
          meetingId={activity.meetingId}
          canDraftWithMira={activity.canDraftWithMira}
        />
      ) : (
        <>
          <AssessmentParticipantPreview activity={activity} />
          <AssessmentHost activity={activity} />
        </>
      )}
      <ActivityNotice error={activity.error} stale={activity.stale} />
    </LiveActivityPanelFrame>
  );
}
