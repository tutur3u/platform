'use client';

import { ArrowLeft } from '@tuturuuu/icons';
import type { TeachPostDetail } from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import {
  type MarkingChange,
  type MarkingField,
  MarkingList,
} from './marking-list';
import { MarkingError, MarkingSkeleton } from './query-states';
import { SaveStatus } from './save-status';
import { GRADEBOOK_FEEDBACK_LIMIT } from './student-panel';
import {
  resultOf,
  useGradebook,
  usePostMarking,
  useStudents,
} from './use-marking-data';

/** As much as Contacts takes for the same text. */
const POST_FEEDBACK_LIMIT = 2000;
/** Stands for the post's own tick when it lists no separate items. */
const WHOLE_POST = 'post';

interface Props {
  courseId: string;
  itemId: string;
  wsId: string;
}

function Frame({
  back,
  children,
  courseId,
  wsId,
}: {
  back: 'assignments' | 'metrics';
  children: ReactNode;
  courseId: string;
  wsId: string;
}) {
  const t = useTranslations('teachOperations');
  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-6 md:px-8 md:py-10">
      <Button asChild size="sm" variant="ghost">
        <Link href={`/${wsId}/${back}?course=${courseId}`}>
          <ArrowLeft aria-hidden />
          {t(`${back}.title`)}
        </Link>
      </Button>
      {children}
    </main>
  );
}

function Heading({
  audience,
  courseId,
  description,
  marked,
  title,
  total,
}: {
  audience: string;
  courseId: string;
  description?: string | null;
  marked: number;
  title: string;
  total: number;
}) {
  const t = useTranslations('teachMarking');
  return (
    <header className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h1 className="wrap-anywhere font-semibold text-2xl tracking-tight">
          {title}
        </h1>
        <span className="text-muted-foreground text-sm tabular-nums">
          {t('progress', { marked, total })}
        </span>
      </div>
      {description && (
        <p className="wrap-anywhere whitespace-pre-wrap text-sm">
          {description}
        </p>
      )}
      <p className="text-muted-foreground text-sm">{audience}</p>
      <SaveStatus courseId={courseId} hint={t('enter_hint')} />
    </header>
  );
}

function Missing() {
  const t = useTranslations('teachMarking');
  return (
    <p className="text-muted-foreground" role="alert">
      {t('not_found')}
    </p>
  );
}

/** Marks one gradebook column for the whole class. */
export function MetricMarkingPage({ courseId, itemId, wsId }: Props) {
  const t = useTranslations('teachMarking');
  const studentsQuery = useStudents(wsId, courseId);
  const { query, save } = useGradebook(wsId, courseId);
  const students = studentsQuery.data;
  const gradebook = query.data;
  const indicator = gradebook?.indicators.find(({ id }) => id === itemId);
  const markOf = (studentId: string) =>
    gradebook?.values.find(
      (mark) => mark.user_id === studentId && mark.indicator_id === itemId
    );

  return (
    <Frame back="metrics" courseId={courseId} wsId={wsId}>
      {studentsQuery.isPending || query.isPending ? (
        <MarkingSkeleton />
      ) : !students || !gradebook ? (
        <MarkingError
          onRetry={() => {
            void studentsQuery.refetch();
            void query.refetch();
          }}
        />
      ) : !indicator ? (
        <Missing />
      ) : (
        <>
          <Heading
            audience={t('gradebook_audience')}
            courseId={courseId}
            marked={
              students.filter(({ id }) => (markOf(id)?.value ?? null) !== null)
                .length
            }
            title={indicator.name}
            total={students.length}
          />
          <MarkingList
            entryOf={(studentId) => {
              const mark = markOf(studentId);
              return {
                approved: false,
                feedback: mark?.feedback ?? null,
                marks: { [itemId]: mark?.value ?? null },
                ticks: {},
              };
            }}
            feedbackLimit={GRADEBOOK_FEEDBACK_LIMIT}
            fields={[
              {
                id: itemId,
                kind: 'mark',
                label: null,
                max: null,
                unit: indicator.unit,
              },
            ]}
            onSave={(user_id, { feedback, mark }) =>
              save({
                indicator_id: itemId,
                user_id,
                ...(feedback === undefined ? {} : { feedback }),
                ...(mark ? { value: mark.value } : {}),
              })
            }
            readOnly={!gradebook.permissions.update}
            students={students}
          />
        </>
      )}
    </Frame>
  );
}

function fieldsOf(
  { homework_content: items }: TeachPostDetail['post'],
  done: string
): MarkingField[] {
  if (items.length === 0)
    return [{ id: WHOLE_POST, kind: 'tick', label: done }];
  return items.map((item) =>
    item.max_score === null
      ? { id: item.id, kind: 'tick', label: item.title }
      : {
          id: item.id,
          kind: 'mark',
          label: items.length > 1 ? item.title : null,
          max: item.max_score,
          unit: null,
        }
  );
}

/** Marks one assignment for the whole class. Nothing has to be handed in. */
export function PostMarkingPage({ courseId, itemId, wsId }: Props) {
  const t = useTranslations('teachMarking');
  const studentsQuery = useStudents(wsId, courseId);
  const { query, save, waiting } = usePostMarking(wsId, courseId, itemId);
  const students = studentsQuery.data;
  const detail = query.data;

  const saveChange = (userId: string, change: MarkingChange) => {
    const { feedback, mark, tick } = change;
    return save(userId, {
      ...(feedback === undefined ? {} : { notes: feedback }),
      // A mark means the homework was done.
      ...(mark
        ? {
            homework_results: {
              [mark.id]: {
                completed: mark.value !== null,
                score: mark.value,
              },
            },
          }
        : {}),
      ...(tick?.id === WHOLE_POST ? { is_completed: tick.value } : {}),
      ...(tick && tick.id !== WHOLE_POST
        ? {
            homework_results: {
              [tick.id]: { completed: tick.value, score: null },
            },
          }
        : {}),
    });
  };

  const isMarked = (userId: string) => {
    if (!detail) return false;
    const result = resultOf(detail, userId);
    const scored = detail.post.homework_content.filter(
      (item) => item.max_score !== null
    );
    return scored.length > 0
      ? scored.every(
          (item) => typeof result.homework_results[item.id]?.score === 'number'
        )
      : result.is_completed || Boolean(result.notes);
  };

  return (
    <Frame back="assignments" courseId={courseId} wsId={wsId}>
      {waiting && (
        <div
          className="flex items-center justify-between gap-3 rounded-lg border p-4"
          role="status"
        >
          <p className="text-muted-foreground text-sm">
            {t('marking_pending')}
          </p>
          <Button variant="outline" onClick={() => void query.refetch()}>
            {t('check_again')}
          </Button>
        </div>
      )}
      {studentsQuery.isPending || query.isPending ? (
        <MarkingSkeleton />
      ) : waiting && !detail ? null : !students || !detail ? (
        <MarkingError
          onRetry={() => {
            void studentsQuery.refetch();
            void query.refetch();
          }}
        />
      ) : (
        <>
          <Heading
            audience={t('post_audience')}
            courseId={courseId}
            description={detail.post.content}
            marked={students.filter(({ id }) => isMarked(id)).length}
            title={detail.post.title || t('untitled_post')}
            total={students.length}
          />
          <MarkingList
            entryOf={(studentId) => {
              const result = resultOf(detail, studentId);
              const items = Object.entries(result.homework_results);
              return {
                approved: result.approval_status === 'APPROVED',
                feedback: result.notes,
                marks: Object.fromEntries(
                  items.map(([id, item]) => [id, item.score])
                ),
                ticks: {
                  ...Object.fromEntries(
                    items.map(([id, item]) => [id, item.completed])
                  ),
                  [WHOLE_POST]: result.is_completed,
                },
              };
            }}
            feedbackLimit={POST_FEEDBACK_LIMIT}
            fields={fieldsOf(detail.post, t('done'))}
            onSave={saveChange}
            readOnly={!detail.permissions.update}
            students={students}
          />
        </>
      )}
    </Frame>
  );
}
