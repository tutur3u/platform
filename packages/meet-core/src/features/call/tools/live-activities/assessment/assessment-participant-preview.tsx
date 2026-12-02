'use client';

import {
  ignorePreviewAction,
  ParticipantPreview,
} from '../../participant-preview';
import type { Activity } from '../activity-kit';
import { AssessmentParticipant } from './assessment-participant';

/** The open assessment as a participant who has not answered sees it. */
export function AssessmentParticipantPreview({
  activity,
}: {
  activity: Activity;
}) {
  const preview: Activity = {
    ...activity,
    canManage: false,
    host: null,
    mine: { ...activity.mine, assessment: {} },
    send: ignorePreviewAction,
  };
  return (
    <ParticipantPreview live={!activity.stale}>
      <AssessmentParticipant activity={preview} />
    </ParticipantPreview>
  );
}
