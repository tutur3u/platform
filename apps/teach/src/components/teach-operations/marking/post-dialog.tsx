'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  createWorkspaceCoursePost,
  type TeachPost,
  updateWorkspaceCoursePost,
} from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import { LocalizedDialogContent } from '@tuturuuu/ui/custom/localized-dialog-content';
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { formatMark, parseMark } from './mark-format';
import { postsKey } from './use-marking-data';

const MAX_SCORE_LIMIT = 1000;

/** Gives the class a new assignment, or edits the given one. */
export function PostDialog({
  courseId,
  onClose,
  post,
  wsId,
}: {
  courseId: string;
  onClose: () => void;
  post?: TeachPost;
  wsId: string;
}) {
  const t = useTranslations('teachMarking');
  const common = useTranslations('common');
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(post?.title ?? '');
  const [content, setContent] = useState(post?.content ?? '');
  const [maxScore, setMaxScore] = useState(
    post
      ? formatMark(post.homework_content[0]?.max_score ?? null, locale)
      : '10'
  );
  // Several items have a mark each, set where they are listed in Contacts.
  const hasOneMark = (post?.homework_content.length ?? 0) <= 1;
  const parsedMax = parseMark(maxScore, MAX_SCORE_LIMIT);
  const isMaxValid = parsedMax.error === null && parsedMax.value !== 0;
  const canSave = Boolean(title.trim()) && (!hasOneMark || isMaxValid);

  const save = useMutation({
    mutationFn: async () => {
      const payload = {
        content: content.trim() || null,
        title: title.trim(),
        ...(hasOneMark ? { max_score: parsedMax.value } : {}),
      };
      if (post) {
        await updateWorkspaceCoursePost(wsId, courseId, post.id, payload);
      } else {
        await createWorkspaceCoursePost(wsId, courseId, payload);
      }
    },
    onError: (error) =>
      toast.error(
        'status' in error && error.status === 409
          ? t('max_below_marks')
          : common('error_saving_content')
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: postsKey(wsId, courseId),
      });
      onClose();
    },
  });

  return (
    <Dialog onOpenChange={(open) => !open && !save.isPending && onClose()} open>
      <LocalizedDialogContent aria-describedby={undefined}>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSave && !save.isPending) save.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{post ? t('edit_post') : t('add_post')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="post-title">{t('name')}</Label>
            <Input
              id="post-title"
              maxLength={128}
              onChange={(event) => setTitle(event.target.value)}
              value={title}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="post-content">{t('content')}</Label>
            <Textarea
              className="max-h-60"
              id="post-content"
              maxLength={10_000}
              onChange={(event) => setContent(event.target.value)}
              rows={4}
              value={content}
            />
          </div>
          {hasOneMark && (
            <div className="space-y-2">
              <Label htmlFor="post-max">{t('max_score')}</Label>
              <Input
                aria-describedby="post-max-help"
                aria-invalid={!isMaxValid}
                className="w-28"
                id="post-max"
                inputMode="decimal"
                onChange={(event) => setMaxScore(event.target.value)}
                value={maxScore}
              />
              <p className="text-muted-foreground text-xs" id="post-max-help">
                {t('max_score_help')}
              </p>
            </div>
          )}
          <DialogFooter>
            <Button
              disabled={save.isPending}
              onClick={onClose}
              type="button"
              variant="outline"
            >
              {common('cancel')}
            </Button>
            <Button disabled={!canSave || save.isPending} type="submit">
              {common('save')}
            </Button>
          </DialogFooter>
        </form>
      </LocalizedDialogContent>
    </Dialog>
  );
}
