'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle } from '@tuturuuu/icons';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import {
  getHandedInHomework,
  type HandedInAttempt,
  returnHomework,
  type UserGroupPostHomeworkItem,
} from '@tuturuuu/internal-api/posts';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@tuturuuu/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import type { HomeworkDetails } from '@tuturuuu/users-core/lib/post-format';
import { HandInSummary } from '@tuturuuu/users-ui/components/hand-in-summary';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { formatMoment } from './hand-in-status';
import { HandedInAnswer } from './handed-in-answer';
import {
  type DraftMark,
  draftMarks,
  MarkFields,
  MarkSummary,
  reviewOf,
} from './mark-fields';

interface Props {
  canMark: boolean;
  groupId: string;
  handIn: NonNullable<HomeworkDetails['hand_in']>;
  /** The newest work is waiting for marks. */
  isWaiting: boolean;
  /** All questions of the homework, which give each its number. */
  items: UserGroupPostHomeworkItem[];
  name: string;
  postId: string;
  timeZone: string;
  userId: string;
  wsId: string;
}

/** Links to files last an hour. Reading again earlier would restart a video. */
const FRESH_MS = 45 * 60_000;

/**
 * One student's handed in work with its marks. Given the time of the newest
 * work as its key, marks typed so far stay while the dialog is closed.
 */
export function MarkingDialog(props: Props) {
  const { canMark, groupId, handIn, isWaiting, name, postId, userId, wsId } =
    props;
  const t = useTranslations('homework_hand_in');
  const locale = useLocale();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(0);
  const [edits, setEdits] = useState<Record<string, DraftMark>>({});
  const questions = props.items.flatMap((item, index) =>
    handIn[item.id] ? [{ ...item, number: index + 1 }] : []
  );

  const queryKey = ['handed-in-homework', wsId, postId, userId];
  const work = useQuery({
    queryKey,
    queryFn: () => getHandedInHomework(wsId, groupId, postId, userId),
    enabled: open,
    staleTime: FRESH_MS,
  });
  const attempts = work.data?.attempts ?? [];
  const attempt = attempts[shown];
  const before = attempts.slice(shown + 1).find(({ review }) => review);
  const marks = {
    ...draftMarks(questions, attempt?.review, before?.review),
    ...edits,
  };
  const { outOfRange, review, unmarked } = reviewOf(questions, marks);
  const canReturn = canMark && shown === 0;
  const hint =
    unmarked.length > 0
      ? t('unmarked', { list: unmarked.join(', ') })
      : outOfRange.length > 0
        ? t('score_out', { list: outOfRange.join(', ') })
        : null;

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey });
    router.refresh();
  };
  const give = useMutation({
    mutationFn: ({ submittedAt }: HandedInAttempt) =>
      returnHomework(wsId, groupId, postId, userId, { submittedAt, review }),
    onSuccess: async ({ told }) => {
      if (told > 0) toast.success(t('returned'));
      else toast.warning(t('returned_unseen'));
      setOpen(false);
      setEdits({});
      await refresh();
    },
    onError: async (error) => {
      const changed = error instanceof InternalApiError && error.status === 409;
      toast.error(t(changed ? 'work_changed' : 'return_failed'));
      if (changed) await refresh();
    },
  });

  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger asChild>
        <Button
          size="sm"
          variant={canMark && isWaiting ? 'default' : 'outline'}
        >
          {t(canMark && isWaiting ? 'mark' : 'view')}
        </Button>
      </DialogTrigger>
      <DialogContent
        aria-describedby={undefined}
        className="flex max-h-[90dvh] flex-col sm:max-w-3xl"
      >
        <DialogHeader>
          <DialogTitle>{t('work_of', { name })}</DialogTitle>
        </DialogHeader>
        {attempts.length > 1 && (
          <Select
            onValueChange={(value) => setShown(Number(value))}
            value={`${shown}`}
          >
            <SelectTrigger aria-label={t('attempt')} className="w-full sm:w-72">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {attempts.map(({ submittedAt }, index) => (
                <SelectItem key={submittedAt} value={`${index}`}>
                  {t('attempt_number', {
                    number: attempts.length - index,
                    time: formatMoment(submittedAt, locale, props.timeZone),
                  })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          {work.isPending ? (
            <div aria-busy="true" className="space-y-3">
              <Skeleton className="h-6 w-1/2" />
              <Skeleton className="h-40 w-full" />
            </div>
          ) : !attempt ? (
            <div className="flex flex-wrap items-center gap-3" role="alert">
              <p>{t('load_failed')}</p>
              <Button
                onClick={() => void work.refetch()}
                size="sm"
                variant="outline"
              >
                {t('retry')}
              </Button>
            </div>
          ) : (
            <ol className="divide-y">
              {questions.map((question) => {
                const { id, number, title } = question;
                const mark = marks[id];
                const last = before?.review?.[id]?.comment;
                return (
                  <li className="space-y-3 py-5 first:pt-0" key={id}>
                    <div className="space-y-1">
                      <h3 className="font-semibold wrap-anywhere">
                        {t('question', { number, title })}
                      </h3>
                      <HandInSummary handIn={handIn[id]} />
                    </div>
                    <HandedInAnswer
                      answer={attempt.answers[id]}
                      number={number}
                    />
                    {!attempt.review && last && (
                      <p className="text-muted-foreground text-sm wrap-anywhere">
                        {t('last_comment', { comment: last })}
                      </p>
                    )}
                    {canReturn && mark ? (
                      <MarkFields
                        disabled={give.isPending}
                        mark={mark}
                        maxScore={question.max_score}
                        number={number}
                        onChange={(next) =>
                          setEdits((current) => ({ ...current, [id]: next }))
                        }
                      />
                    ) : (
                      <MarkSummary
                        mark={attempt.review?.[id]}
                        maxScore={question.max_score}
                      />
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </div>
        {canReturn && attempt && (
          <DialogFooter className="items-center gap-3">
            {hint && (
              <p
                className="text-muted-foreground text-sm sm:mr-auto"
                role="status"
              >
                {hint}
              </p>
            )}
            <Button
              disabled={hint !== null || give.isPending}
              onClick={() => give.mutate(attempt)}
            >
              {give.isPending && (
                <LoaderCircle aria-hidden="true" className="animate-spin" />
              )}
              {t(attempt.review ? 'return_again' : 'return')}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
