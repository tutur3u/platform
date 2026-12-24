'use client';

import { useMutation } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import {
  EXAM_COMMENT_LIMIT,
  type ParentPortalPreviewItem,
  saveParentPortalComment,
} from './api';

/** What the teacher says about one test or mark, read by the family with it. */
export function ExamComment({
  canEdit,
  item,
  label,
  onSaved,
  verificationId,
  wsId,
}: {
  canEdit: boolean;
  item: ParentPortalPreviewItem & { kind: 'attempt' | 'metric' };
  label: string;
  onSaved: () => Promise<unknown>;
  verificationId: string;
  wsId: string;
}) {
  const t = useTranslations('parent-portal');
  const [draft, setDraft] = useState<string | null>(null);
  const saved = item.feedback ?? null;
  const save = useMutation({
    mutationFn: (comment: string) =>
      saveParentPortalComment(wsId, verificationId, {
        kind: item.kind,
        id: item.source_id,
        comment,
      }),
    onSuccess: async () => {
      await onSaved();
      setDraft(null);
      toast.success(t('comment.saved'));
    },
    // The draft stays open for another try.
    onError: () => {
      toast.error(t('comment.failed'));
    },
  });

  if (draft === null) {
    return (
      <div className="mt-2 space-y-1 text-sm">
        {saved && <p className="whitespace-pre-wrap wrap-anywhere">{saved}</p>}
        {canEdit && (
          <Button
            aria-label={t(saved ? 'comment.edit_for' : 'comment.add_for', {
              item: label,
            })}
            onClick={() => setDraft(saved ?? '')}
            size="sm"
            variant="outline"
          >
            {t(saved ? 'comment.edit' : 'comment.add')}
          </Button>
        )}
      </div>
    );
  }
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!save.isPending) save.mutate(draft);
  };
  return (
    <form className="mt-2 space-y-2" onSubmit={submit}>
      <Textarea
        aria-label={t('comment.label', { item: label })}
        autoFocus
        disabled={save.isPending}
        maxLength={EXAM_COMMENT_LIMIT}
        onChange={(event) => setDraft(event.target.value)}
        value={draft}
      />
      {item.release_state === 'published' && (
        <p className="text-muted-foreground text-xs">
          {t('comment.shared_hint')}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          disabled={save.isPending || draft.trim() === (saved ?? '')}
          size="sm"
          type="submit"
        >
          {t('comment.save')}
        </Button>
        <Button
          disabled={save.isPending}
          onClick={() => setDraft(null)}
          size="sm"
          type="button"
          variant="ghost"
        >
          {t('cancel')}
        </Button>
      </div>
    </form>
  );
}
