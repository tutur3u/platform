'use client';

import { Badge } from '@tuturuuu/ui/badge';
import { useLocale, useTranslations } from 'next-intl';
import type { CSSProperties } from 'react';
import type {
  ParentPortalPreviewItem,
  ParentPortalRecords,
  ParentPortalReportRecords,
} from './api';
import { formatPeriod, formatShortDay } from './days';
import type { ReportState } from './item-previews';
import { LoadingRows } from './loading-rows';
import { PreviewError, PreviewSection } from './preview-parts';
import { ReportLesson } from './report-lesson';
import { scoreHistory } from './score-history';

/** What this staff member may see of a report's class records. */
export type RecordsVisibility = {
  canViewAttendance: boolean;
  canViewPosts: boolean;
  canViewScores: boolean;
};

/** One report with the content and order the family reads in the app. */
export function ReportRecords({
  item,
  state,
  visibility,
}: {
  item: ParentPortalPreviewItem;
  state: ReportState;
  visibility: RecordsVisibility;
}) {
  const t = useTranslations('parent-portal');
  return (
    <div className="space-y-4 border-l pl-3 text-sm">
      {state.status === 'ready' && (
        <Heading item={item} preview={state.preview} />
      )}
      <ReportText item={item} />
      {state.status === 'loading' ? (
        <LoadingRows srLabel={t('records.loading')} />
      ) : state.status === 'error' ? (
        <PreviewError onRetry={state.retry}>{t('records.failed')}</PreviewError>
      ) : state.preview.records ? (
        <Records records={state.preview.records} visibility={visibility} />
      ) : (
        <p className="text-muted-foreground">{t('records.none')}</p>
      )}
    </div>
  );
}

/** What the teacher wrote in the report itself. */
export function ReportText({ item }: { item: ParentPortalPreviewItem }) {
  const t = useTranslations('parent-portal');
  return (
    <>
      {item.result && (
        <PreviewSection title={t('records.overview')}>
          <p className="wrap-anywhere whitespace-pre-wrap">{item.result}</p>
        </PreviewSection>
      )}
      {item.feedback && (
        <PreviewSection title={t('records.teacher_comment')}>
          <p className="wrap-anywhere whitespace-pre-wrap">{item.feedback}</p>
        </PreviewSection>
      )}
    </>
  );
}

function Heading({
  item,
  preview,
}: {
  item: ParentPortalPreviewItem;
  preview: ParentPortalReportRecords;
}) {
  const t = useTranslations('parent-portal');
  const locale = useLocale();
  const { className, periodEnd, periodStart } = preview;
  const { change, scores } = scoreHistory(
    preview.reports,
    { className, periodEnd, periodStart, score: item.grade },
    item.release_id
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <p className="wrap-anywhere font-medium">
          {[formatPeriod(preview, locale), className]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {item.grade && (
          <p>
            {t('records.overall_score')}:{' '}
            <span className="font-medium tabular-nums">{item.grade}</span>
            {change && (
              <span className="text-muted-foreground">
                {' · '}
                {t(
                  change.by > 0
                    ? 'records.score_up'
                    : change.by < 0
                      ? 'records.score_down'
                      : 'records.score_same',
                  {
                    by: String(Math.abs(change.by)),
                    month: formatPeriod(change.from, locale, 'inline'),
                  }
                )}
              </span>
            )}
          </p>
        )}
      </div>
      <ScoreTrend scores={scores.slice(-6)} />
    </div>
  );
}

/** Overall scores of the class, once there are two to compare. */
function ScoreTrend({
  scores,
}: {
  scores: ReturnType<typeof scoreHistory>['scores'];
}) {
  const t = useTranslations('parent-portal');
  const locale = useLocale();
  const top = Math.max(...scores.map(({ score }) => score));
  if (scores.length < 2 || top <= 0) return null;
  return (
    <div className="space-y-2">
      <p className="font-medium">{t('records.score_trend')}</p>
      <ol className="flex items-start gap-2">
        {scores.map(({ report, score }, index) => (
          <li
            className="flex max-w-16 flex-1 flex-col items-center gap-1 text-xs"
            key={`${report.periodStart}-${index}`}
          >
            <span className="tabular-nums">{report.score}</span>
            <span className="flex h-16 w-full items-end">
              <span
                className={`h-(--score-height) min-h-1 w-full rounded-t-sm ${index === scores.length - 1 ? 'bg-primary' : 'bg-muted-foreground/40'}`}
                // From zero, so heights compare fairly.
                style={
                  {
                    '--score-height': `${(score / top) * 100}%`,
                  } as CSSProperties
                }
              />
            </span>
            <span className="text-center text-muted-foreground">
              {formatPeriod(report, locale, 'short')}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function Records({
  records,
  visibility,
}: {
  records: ParentPortalRecords;
  visibility: RecordsVisibility;
}) {
  const t = useTranslations('parent-portal');
  const { attendance, lessons, marks } = records;
  const total = attendance
    ? attendance.present + attendance.late + attendance.absent
    : 0;
  const hidden = [
    !visibility.canViewAttendance && t('records.attendance_hidden'),
    !visibility.canViewPosts && t('records.posts_hidden'),
    !visibility.canViewScores && t('records.marks_hidden'),
  ].filter(Boolean);
  return (
    <>
      {attendance && total > 0 && (
        <PreviewSection
          title={t('records.attendance')}
          value={t('records.attended_of', {
            attended: attendance.present + attendance.late,
            total,
          })}
        >
          <p>{t('records.attendance_counts', attendance)}</p>
        </PreviewSection>
      )}
      {lessons.length > 0 && (
        <PreviewSection title={t('records.lessons')}>
          <ul className="divide-y">
            {lessons.map((lesson, index) => (
              <ReportLesson key={`${lesson.date}-${index}`} lesson={lesson} />
            ))}
          </ul>
        </PreviewSection>
      )}
      {marks && marks.length > 0 && (
        <PreviewSection title={t('records.marks')}>
          <ul className="space-y-2">
            {marks.map((mark, index) => (
              <Mark key={`${mark.date}-${index}`} mark={mark} />
            ))}
          </ul>
        </PreviewSection>
      )}
      {total === 0 && lessons.length === 0 && !marks?.length && (
        <p className="text-muted-foreground">{t('records.empty')}</p>
      )}
      {hidden.length > 0 && (
        <p className="text-muted-foreground text-xs">{hidden.join(' ')}</p>
      )}
    </>
  );
}

function Mark({
  mark,
}: {
  mark: NonNullable<ParentPortalRecords['marks']>[number];
}) {
  const t = useTranslations('parent-portal');
  const locale = useLocale();
  const day = formatShortDay(mark.date, locale);
  // A unit such as "/10" belongs to the number; a word does not.
  const unit = mark.unit && (/^[/%]/.test(mark.unit) ? '' : ' ') + mark.unit;
  return (
    <li>
      <div className="flex justify-between gap-3">
        <div className="min-w-0">
          <p className="wrap-anywhere">{mark.name}</p>
          <p className="text-muted-foreground text-xs">
            {mark.kind === 'test' ? `${t('records.test')} · ${day}` : day}
          </p>
        </div>
        <p className="shrink-0 font-medium tabular-nums">
          {mark.value}
          {unit}
        </p>
      </div>
      {mark.feedback && (
        <p className="wrap-anywhere whitespace-pre-wrap">{mark.feedback}</p>
      )}
      {mark.commentNotShared && (
        <Badge variant="outline">{t('records.comment_not_shared')}</Badge>
      )}
    </li>
  );
}
