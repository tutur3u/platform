'use client';

import type { ComponentProps } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { upskiiPresentationKey } from '@tuturuuu/realtime/meet/room-upskii-presentation';
import { UpskiiNativePanel } from '../upskii-native-panel';
import type { UpskiiRoomSnapshot } from '../upskii-store';
import { useLiveAssessmentTiming } from './clock';
import { UpskiiLiveHostControls } from './host-controls';

export function UpskiiLiveAssessmentPanel({
  clock,
  canManage,
  progress,
  guest,
  refresh,
  ...activity
}: ComponentProps<typeof UpskiiNativePanel> & {
  clock: NonNullable<UpskiiRoomSnapshot['live']>;
  canManage: boolean;
  progress?: UpskiiRoomSnapshot['progress'];
  guest: boolean;
  refresh: () => void;
}) {
  const t = useTranslations('meet.call.upskii.live');
  const format = useFormatter();
  const { run } = clock;
  const { phase, seconds } = useLiveAssessmentTiming(clock);
  return (
    <div className="w-full max-w-3xl space-y-3 text-left">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <p className="font-medium">
          {run.mode === 'host-paced'
            ? t('question', {
                current: run.questionIndex + 1,
                total: run.questionCount,
              })
            : t('self_paced')}
        </p>
        {phase === 'open' ? (
          <p role="timer" className="tabular-nums">
            {t('remaining', {
              minutes: format.number(Math.floor(seconds / 60)),
              seconds: format.number(seconds % 60, { minimumIntegerDigits: 2 }),
            })}
          </p>
        ) : (
          <p role="status">
            {phase === 'waiting' ? t('starting', { seconds }) : t('closed')}
          </p>
        )}
      </div>
      {canManage && (
        <UpskiiLiveHostControls
          meetingId={activity.meetingId}
          presentationKey={upskiiPresentationKey(activity.presentation)}
          run={run}
          phase={phase}
          progress={progress}
          refresh={refresh}
        />
      )}
      {phase !== 'waiting' && (
        <UpskiiNativePanel {...activity} live={{ run, phase, guest }} />
      )}
    </div>
  );
}
