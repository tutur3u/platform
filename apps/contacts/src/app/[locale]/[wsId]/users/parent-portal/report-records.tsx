'use client';

import { useQueries } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import {
  type ParentPortalPreviewItem,
  type ParentPortalReportRecords,
  previewParentPortalReportRecords,
} from './api';
import { LoadingRows } from './loading-rows';

export type RecordsState =
  | { status: 'loading' }
  | { status: 'error'; retry: () => void }
  | { status: 'ready'; preview: ParentPortalReportRecords };

/**
 * Class records of the ticked or opened reports, keyed by report. They load on
 * demand because one page can list a hundred reports.
 */
export function useReportRecords(
  wsId: string,
  verificationId: string,
  items: ParentPortalPreviewItem[]
) {
  const queries = useQueries({
    queries: items.map((item) => ({
      // Under the 'preview' key, so every refresh of the list drops it too.
      queryKey: [
        'parent-portal',
        wsId,
        'preview',
        verificationId,
        'records',
        item.source_id,
        item.digest,
        item.release_state,
      ],
      queryFn: () =>
        previewParentPortalReportRecords(wsId, verificationId, item.source_id),
      retry: false,
    })),
  });
  return new Map<string, RecordsState>(
    items.map((item, index) => {
      const query = queries[index];
      if (query?.data) {
        return [item.source_id, { status: 'ready', preview: query.data }];
      }
      if (query?.isError && !query.isFetching) {
        return [
          item.source_id,
          { status: 'error', retry: () => void query.refetch() },
        ];
      }
      return [item.source_id, { status: 'loading' }];
    })
  );
}

/** What the family receives with one report, as staff preview it. */
export function ReportRecords({ state }: { state: RecordsState }) {
  const t = useTranslations('parent-portal');
  const locale = useLocale();
  if (state.status === 'loading') {
    return <LoadingRows srLabel={t('records.loading')} />;
  }
  if (state.status === 'error') {
    return (
      <div className="flex flex-wrap items-center gap-2" role="alert">
        <p className="text-destructive text-xs">{t('records.failed')}</p>
        <Button onClick={state.retry} size="sm" variant="outline">
          {t('records.retry')}
        </Button>
      </div>
    );
  }
  const { records } = state.preview;
  if (!records) {
    return <p className="text-muted-foreground text-xs">{t('records.none')}</p>;
  }
  const formatter = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
  // Dates are calendar days, so they are read and shown in one fixed zone.
  const day = (value: string) =>
    formatter.format(new Date(`${value}T00:00:00Z`));
  return (
    <div className="space-y-3 border-l pl-3 text-sm">
      <p className="text-muted-foreground text-xs">
        {t('records.period', {
          start: day(records.periodStart),
          end: day(records.periodEnd),
        })}
        {' · '}
        {t('records.attendance', records.attendance)}
      </p>
      <RecordsGroup
        empty={records.lessons.length === 0 ? t('records.empty') : null}
        title={t('records.lessons')}
      >
        {records.lessons.map((lesson, index) => (
          <RecordsRow
            date={lesson.date}
            day={day(lesson.date)}
            key={`${lesson.date}-${index}`}
            title={lesson.title ?? t('records.untitled_lesson')}
            value={lesson.status && t(`records.status.${lesson.status}`)}
          >
            <Detail text={lesson.summary} />
            <Detail label={t('feedback')} text={lesson.feedback} />
            {(lesson.homework.length > 0 ||
              lesson.homeworkCompleted !== null) && (
              <p className="mt-1 text-xs">
                <span className="font-medium">{t('records.homework')}</span>
                {lesson.homework.length === 0 &&
                  `: ${t(lesson.homeworkCompleted ? 'records.done' : 'records.not_done')}`}
              </p>
            )}
            {lesson.homework.length > 0 && (
              <ul className="text-muted-foreground text-xs">
                {lesson.homework.map((item, position) => (
                  <li
                    className="flex justify-between gap-3"
                    key={`${item.title}-${position}`}
                  >
                    <span className="min-w-0 wrap-anywhere">{item.title}</span>
                    <span className="shrink-0">
                      {[
                        t(
                          item.completed === null
                            ? 'records.not_checked'
                            : item.completed
                              ? 'records.done'
                              : 'records.not_done'
                        ),
                        item.score !== null &&
                          item.maxScore !== null &&
                          `${item.score}/${item.maxScore}`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </RecordsRow>
        ))}
      </RecordsGroup>
      <RecordsGroup
        empty={
          records.marks === null
            ? t('records.marks_hidden')
            : records.marks.length === 0
              ? t('records.empty')
              : null
        }
        title={t('records.marks')}
      >
        {(records.marks ?? []).map((mark, index) => (
          <RecordsRow
            date={mark.date}
            day={day(mark.date)}
            key={`${mark.date}-${index}`}
            title={mark.name}
            // A unit such as "/10" belongs to the number; a word does not.
            value={`${mark.value}${/^[/%]/.test(mark.unit ?? '/') ? '' : ' '}${mark.unit ?? ''}`}
          >
            <Detail text={mark.feedback} />
          </RecordsRow>
        ))}
      </RecordsGroup>
    </div>
  );
}

function RecordsGroup({
  children,
  empty,
  title,
}: {
  children: ReactNode;
  /** Said instead of a list when there is nothing to list. */
  empty: string | null;
  title: string;
}) {
  return (
    <div>
      <p className="font-medium">{title}</p>
      {empty ? (
        <p className="text-muted-foreground text-xs">{empty}</p>
      ) : (
        <ul className="mt-1 space-y-2">{children}</ul>
      )}
    </div>
  );
}

function RecordsRow({
  children,
  date,
  day,
  title,
  value,
}: {
  children: ReactNode;
  date: string;
  day: string;
  title: string;
  value: string | null;
}) {
  return (
    <li className="flex gap-3">
      <time className="w-16 shrink-0 text-muted-foreground" dateTime={date}>
        {day}
      </time>
      <div className="min-w-0 flex-1">
        <p className="wrap-anywhere">{title}</p>
        {children}
      </div>
      {value && <span className="shrink-0">{value}</span>}
    </li>
  );
}

function Detail({ label, text }: { label?: string; text: string | null }) {
  if (!text) return null;
  return (
    <p className="whitespace-pre-wrap wrap-anywhere text-muted-foreground text-xs">
      {label && <span className="font-medium text-foreground">{label}: </span>}
      {text}
    </p>
  );
}
