'use client';

import { ChartColumn, ClipboardCheck, Hourglass, Lock } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { useTranslations } from 'next-intl';
import {
  type MeetParticipantResults,
  resultMark,
} from '../lib/activity-results';
import { ResultAnswer, ResultFeedback } from './activity-results-detail';
import { ResultsSection, ResultsStat } from './activity-results-overview';

/** A learner's own released results; class figures never reach this view. */
export function ActivityResultsMine({
  data,
}: {
  data: MeetParticipantResults;
}) {
  const t = useTranslations('meet.activity_results');
  const marks = data.results.flatMap((row) => {
    const mark = resultMark(row);
    return mark === null ? [] : [mark];
  });
  const average = marks.length
    ? Math.round(
        (marks.reduce((sum, mark) => sum + mark, 0) / marks.length) * 10
      ) / 10
    : null;
  const waiting = data.results.length - marks.length;

  return (
    <section
      aria-labelledby="meet-activity-results-mine"
      className="grid gap-4"
    >
      <h2
        className="font-semibold text-lg tracking-tight"
        id="meet-activity-results-mine"
      >
        {t('my_results')}
      </h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <ResultsStat
          detail={t('mine_detail', { marked: marks.length, waiting })}
          icon={<ChartColumn className="size-4" />}
          label={t('your_grade')}
          progress={average}
          value={average === null ? '—' : `${average}%`}
        />
        <ResultsStat
          detail={t('answered', { count: data.results.length })}
          icon={<ClipboardCheck className="size-4" />}
          label={t('activities')}
          value={String(data.attempts.length)}
        />
      </div>
      <ResultsSection title={t('answers')}>
        <div className="grid gap-4">
          {data.attempts.map((attempt) => (
            <section className="grid gap-2" key={attempt.id}>
              <h4 className="font-medium text-muted-foreground text-xs">
                {attempt.title}
              </h4>
              {data.results
                .filter((row) => row.attempt_ref === attempt.id)
                .map((result) => (
                  <ResultAnswer key={result.id} result={result}>
                    {result.feedback && (
                      <ResultFeedback text={result.feedback} />
                    )}
                    {resultMark(result) === null && (
                      <Badge className="w-fit" size="sm" variant="secondary">
                        <Hourglass />
                        {t('waiting_for_mark')}
                      </Badge>
                    )}
                  </ResultAnswer>
                ))}
            </section>
          ))}
        </div>
        <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
          <Lock className="size-3.5" />
          {t('private_note')}
        </p>
      </ResultsSection>
    </section>
  );
}
