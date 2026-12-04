'use client';

import { useMutation } from '@tanstack/react-query';
import { RefreshCw, Sparkles } from '@tuturuuu/icons';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import {
  analyzeMeetAssessment,
  type MeetAssessmentAnalysis,
} from '@tuturuuu/internal-api/meet-live-activities';
import { Empty } from '@tuturuuu/ui/empty';
import { useTranslations } from 'next-intl';
import { useRoomContentLocale } from '../../context';
import { useId } from 'react';
import { MiraAdultNotice } from '../../../../live-assistant/mira-adult-notice';
import { MiraBlockedNotice } from '../../../../meet-ai-refusal/mira-blocked-notice';
import { ToolAction } from '../../tool-ui';
import { AssessmentAnalysisReport } from './assessment-analysis-report';

type Item = { id: string; prompt: string };

/** The room's own refusals name what happened; anything else is generic. */
function errorKey(error: unknown) {
  if (!(error instanceof InternalApiError)) return 'error';
  if (error.code === 'ASSESSMENT_ANALYSIS_BUSY') return 'busy';
  if (error.code === 'MIRA_ROOM_CONSENT_REQUIRED') return 'consent_changed';
  if (error.code === 'ASSESSMENT_ANALYSIS_STALE') return 'answers_changed';
  if (error.code === 'ASSESSMENT_ANALYSIS_NEEDS_MORE_ANSWERS')
    return 'needs_more_answers';
  return 'error';
}

/**
 * Mira's reading of the assessment for its managers: per-question
 * difficulty, misconceptions, a summary and follow-ups. It runs only when a
 * manager asks, under the same Private Mira gates and credits as drafting.
 */
export function AssessmentAnalysis({
  meetingId,
  items,
  responseCount,
}: {
  meetingId: string;
  items: Item[];
  responseCount: number;
}) {
  const t = useTranslations('meet.call.live_activities.assessment.analysis');
  const locale = useRoomContentLocale();
  const noticeId = useId();
  const mutation = useMutation({
    mutationFn: () => analyzeMeetAssessment(meetingId, { locale }),
    retry: false,
  });
  const result = mutation.data;
  const analysis: MeetAssessmentAnalysis | null =
    result?.kind === 'ready' ? result.analysis : null;
  const empty = responseCount === 0 || result?.kind === 'empty';
  return (
    <section
      aria-label={t('title')}
      data-testid="assessment-analysis"
      className="flex flex-col gap-3 rounded-2xl border p-3"
    >
      <header className="flex flex-wrap items-center gap-2">
        <h4 className="flex min-w-0 flex-1 items-center gap-1.5 font-semibold text-sm">
          <Sparkles aria-hidden className="size-4" />
          {t('title')}
        </h4>
        <ToolAction
          variant={analysis ? 'outline' : 'default'}
          icon={analysis ? RefreshCw : Sparkles}
          label={t(analysis ? 'refresh' : 'run')}
          busy={mutation.isPending}
          disabled={responseCount === 0 || mutation.isPending}
          aria-describedby={noticeId}
          onClick={() => mutation.mutate()}
        />
      </header>
      {!analysis && <MiraAdultNotice id={noticeId} />}
      {mutation.isError && (
        <MiraBlockedNotice
          error={mutation.error}
          meetingId={meetingId}
          retry={() => mutation.mutate()}
        >
          <p role="alert" className="text-destructive text-sm">
            {t(errorKey(mutation.error))}
          </p>
        </MiraBlockedNotice>
      )}
      {empty && !analysis ? (
        <Empty compact dashed icon={Sparkles} title={t('empty')} />
      ) : (
        analysis && (
          <AssessmentAnalysisReport analysis={analysis} items={items} />
        )
      )}
    </section>
  );
}
