'use client';

import { ListChecks } from '@tuturuuu/icons';
import type { PostApprovalItem } from '@tuturuuu/types/db';
import { useTranslations } from 'next-intl';
import { ApprovalPostText } from './approval-post-text';

/** The homework of a class post with one student's results, for approvers. */
export function ApprovalHomework({
  item: { homework, homework_note: note },
  wsId,
}: {
  item: Pick<PostApprovalItem, 'homework' | 'homework_note'>;
  wsId: string;
}) {
  const t = useTranslations('approvals.detail');
  if (!homework?.length && !note) return null;
  return (
    <section className="space-y-2">
      <h3 className="flex items-center gap-2 font-medium text-muted-foreground text-sm">
        <ListChecks className="h-4 w-4" />
        {t('homework')}
      </h3>
      {note && (
        <ApprovalPostText content={note.content} text={note.text} wsId={wsId}>
          <p className="wrap-anywhere whitespace-pre-wrap text-sm">
            {note.text}
          </p>
        </ApprovalPostText>
      )}
      <ul className="divide-y border-y text-sm">
        {homework?.map((item) => (
          <li
            className="flex items-start justify-between gap-4 py-2"
            key={item.id}
          >
            <div className="min-w-0 wrap-anywhere">
              <p>{item.title}</p>
              {item.description && (
                <ApprovalPostText
                  content={item.formatted}
                  text={item.description}
                  wsId={wsId}
                >
                  <p className="whitespace-pre-wrap text-muted-foreground text-xs">
                    {item.description}
                  </p>
                </ApprovalPostText>
              )}
            </div>
            <p className="shrink-0 text-right tabular-nums">
              {t(
                item.completed === null
                  ? 'homeworkUnchecked'
                  : item.completed
                    ? 'homeworkDone'
                    : 'homeworkNotDone'
              )}
              {item.max_score !== null && (
                <span className="block text-muted-foreground text-xs">
                  {item.score === null
                    ? t('homeworkNoMark', { max: item.max_score })
                    : t('homeworkMark', {
                        max: item.max_score,
                        score: item.score,
                      })}
                </span>
              )}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
