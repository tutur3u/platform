'use client';

import { useLocale, useTranslations } from 'next-intl';
import type { ParentPortalLesson } from './api';
import { formatShortDay } from './days';
import { PreviewSection, Written } from './preview-parts';

type Homework = ParentPortalLesson['homework'][number];

/** How many items are done, or null when a teacher has checked none. */
function homeworkCount(homework: Homework[]) {
  if (homework.every(({ completed }) => completed === null)) return null;
  return {
    done: homework.filter(({ completed }) => completed).length,
    total: homework.length,
  };
}

function useDoneLabel() {
  const t = useTranslations('parent-portal');
  return (completed: boolean | null) =>
    t(
      completed === null
        ? 'records.not_checked'
        : completed
          ? 'records.done'
          : 'records.not_done'
    );
}

/** One lesson of a report. It opens in place, where the app opens a page. */
export function ReportLesson({ lesson }: { lesson: ParentPortalLesson }) {
  const t = useTranslations('parent-portal');
  const locale = useLocale();
  const { homework, status } = lesson;
  const count = homeworkCount(homework);
  return (
    <li>
      <details className="py-2">
        <summary className="cursor-pointer rounded-sm focus-visible:outline-2 focus-visible:outline-ring">
          <time className="text-muted-foreground" dateTime={lesson.date}>
            {formatShortDay(lesson.date, locale)}
          </time>{' '}
          <span className="wrap-anywhere font-medium">
            {lesson.title ?? t('records.untitled_lesson')}
          </span>
          {status && (
            <span className="text-muted-foreground">
              {' · '}
              {t(`records.status.${status}`)}
            </span>
          )}
          {count && (
            <span className="text-muted-foreground">
              {' · '}
              {t('records.homework')}: {t('records.homework_done', count)}
            </span>
          )}
        </summary>
        <div className="mt-2 pl-4">
          <LessonDetails lesson={lesson} />
        </div>
      </details>
    </li>
  );
}

/** What was taught, the teacher's words and the homework. */
export function LessonDetails({ lesson }: { lesson: ParentPortalLesson }) {
  const t = useTranslations('parent-portal');
  const done = useDoneLabel();
  const { homework, homeworkCompleted } = lesson;
  return (
    <div className="space-y-3">
      <PreviewSection title={t('records.lesson_summary')}>
        <Written empty={t('records.no_summary')} text={lesson.summary} />
      </PreviewSection>
      <PreviewSection title={t('records.lesson_feedback')}>
        <Written
          empty={t('records.no_lesson_feedback')}
          text={lesson.feedback}
        />
      </PreviewSection>
      <PreviewSection title={t('records.homework')}>
        {homework.length > 0 ? (
          <ul className="space-y-2">
            {homework.map((item, index) => (
              <HomeworkItem homework={item} key={`${item.title}-${index}`} />
            ))}
          </ul>
        ) : homeworkCompleted === null ? (
          <Written empty={t('records.no_homework')} text={null} />
        ) : (
          <p>{done(homeworkCompleted)}</p>
        )}
      </PreviewSection>
    </div>
  );
}

function HomeworkItem({ homework }: { homework: Homework }) {
  const t = useTranslations('parent-portal');
  const done = useDoneLabel();
  const { description, maxScore, score } = homework;
  // An item without a highest mark may still carry a mark.
  const mark = score && (maxScore ? `${score}/${maxScore}` : score);
  return (
    <li>
      <div className="flex justify-between gap-3">
        <p className="wrap-anywhere min-w-0">{homework.title}</p>
        <p className="shrink-0 text-muted-foreground">
          {[
            done(homework.completed),
            mark ?? (maxScore ? t('records.not_marked') : null),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
      {description && (
        <p className="wrap-anywhere whitespace-pre-wrap text-muted-foreground">
          <span className="font-medium">{t('records.what_to_do')}:</span>{' '}
          {description}
        </p>
      )}
    </li>
  );
}
