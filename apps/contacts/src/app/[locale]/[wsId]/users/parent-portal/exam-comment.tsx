'use client';

import { useMutation } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import {
  EXAM_COMMENT_LIMIT,
  isOwnFamilyError,
  isStalePreviewError,
  type ParentPortalPreviewItem,
  saveParentPortalComment,
  shareParentPortalComment,
} from './api';

type Props = {
  canEdit: boolean;
  item: ParentPortalPreviewItem & { kind: 'attempt' | 'metric' };
  label: string;
  onSaved: () => Promise<unknown>;
  verificationId: string;
  wsId: string;
};

/**
 * What the teacher says about one test or mark. It stays with staff until they
 * share it with this parent, and so does every later edit.
 */
export function ExamComment(props: Props) {
  const { canEdit, item, label } = props;
  const t = useTranslations('parent-portal');
  const [editing, setEditing] = useState(false);
  const saved = item.feedback ?? null;
  const shared = item.shared_comment ?? null;
  if (editing) {
    return <CommentForm {...props} onClose={() => setEditing(false)} />;
  }
  return (
    <div className="mt-2 space-y-1 text-sm">
      {saved && <p className="wrap-anywhere whitespace-pre-wrap">{saved}</p>}
      {(saved || shared) && (
        <p className="text-muted-foreground text-xs">
          {t(
            shared === null
              ? 'comment.private'
              : shared === saved
                ? 'comment.shared'
                : 'comment.edited'
          )}
        </p>
      )}
      {shared !== null && shared !== saved && (
        <p className="wrap-anywhere whitespace-pre-wrap text-muted-foreground text-xs">
          <span className="font-medium">{t('comment.parent_reads')}:</span>{' '}
          {shared}
        </p>
      )}
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <ShareButtons {...props} saved={saved} shared={shared} />
          <Button
            aria-label={t(saved ? 'comment.edit_for' : 'comment.add_for', {
              item: label,
            })}
            onClick={() => setEditing(true)}
            size="sm"
            variant="outline"
          >
            {t(saved ? 'comment.edit' : 'comment.add')}
          </Button>
        </div>
      )}
    </div>
  );
}

function ShareButtons({
  item,
  label,
  onSaved,
  saved,
  shared,
  verificationId,
  wsId,
}: Props & { saved: string | null; shared: string | null }) {
  const t = useTranslations('parent-portal');
  const share = useMutation({
    mutationFn: (comment: string | null) =>
      shareParentPortalComment(wsId, verificationId, {
        kind: item.kind,
        id: item.source_id,
        comment,
      }),
    onSuccess: async (_, comment) => {
      await onSaved();
      toast.success(
        t(comment === null ? 'comment.sharing_stopped' : 'comment.now_shared')
      );
    },
    onError: async (error) => {
      toast.error(
        t(
          isStalePreviewError(error)
            ? 'preview_stale'
            : isOwnFamilyError(error)
              ? 'own_family'
              : 'action_failed'
        )
      );
      await onSaved();
    },
  });
  // The family opens a comment from its test or mark, so that comes first.
  const readable = item.release_state === 'published';
  return (
    <>
      {saved !== null && saved !== shared && (
        <Button
          aria-label={t('comment.share_for', { item: label })}
          disabled={!readable || share.isPending}
          onClick={() => share.mutate(saved)}
          size="sm"
        >
          {t(shared === null ? 'comment.share' : 'comment.share_edit')}
        </Button>
      )}
      {shared !== null && (
        <Button
          aria-label={t('comment.stop_for', { item: label })}
          disabled={share.isPending}
          onClick={() => share.mutate(null)}
          size="sm"
          variant="outline"
        >
          {t('comment.stop')}
        </Button>
      )}
      {saved !== null && shared === null && !readable && (
        <p className="w-full text-muted-foreground text-xs">
          {t('comment.share_first')}
        </p>
      )}
    </>
  );
}

function CommentForm({
  item,
  label,
  onClose,
  onSaved,
  verificationId,
  wsId,
}: Props & { onClose: () => void }) {
  const t = useTranslations('parent-portal');
  const saved = item.feedback ?? '';
  const [draft, setDraft] = useState(saved);
  const save = useMutation({
    mutationFn: (comment: string) =>
      saveParentPortalComment(wsId, verificationId, {
        kind: item.kind,
        id: item.source_id,
        comment,
      }),
    onSuccess: async () => {
      await onSaved();
      toast.success(t('comment.saved'));
      onClose();
    },
    // The draft stays open for another try.
    onError: (error) => {
      toast.error(t(isOwnFamilyError(error) ? 'own_family' : 'comment.failed'));
    },
  });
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
      <div className="flex gap-2">
        <Button
          disabled={save.isPending || draft.trim() === saved}
          size="sm"
          type="submit"
        >
          {t('comment.save')}
        </Button>
        <Button
          disabled={save.isPending}
          onClick={onClose}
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
