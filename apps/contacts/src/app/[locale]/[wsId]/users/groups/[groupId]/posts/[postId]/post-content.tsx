'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Pencil } from '@tuturuuu/icons';
import { updateUserGroupPost } from '@tuturuuu/internal-api/posts';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import {
  MAX_LONG_TEXT_LENGTH,
  MAX_MEDIUM_TEXT_LENGTH,
  MAX_NAME_LENGTH,
} from '@tuturuuu/utils/constants';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { PostInputField, PostTextareaField } from '../../post-form-field';
import {
  isSamePostText,
  type PostText,
  PostTextEditor,
  PostTextView,
} from '../../post-text';

type Fields = { title: string; body: PostText; notes: string };

/** The words of one class post, which staff edit where they read them. */
export function PostContent({
  canApprove,
  canUpdate,
  groupId,
  post,
  postId,
  wsId,
}: {
  canApprove: boolean;
  canUpdate: boolean;
  groupId: string;
  post: Fields;
  postId: string;
  wsId: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Fields | null>(null);
  const [blocked, setBlocked] = useState(false);
  const save = useMutation({
    mutationFn: async (next: Fields) => {
      // Only what changed, so an edit made elsewhere meanwhile is kept.
      const changes = {
        ...(next.title !== post.title && { title: next.title }),
        ...(!isSamePostText(next.body, post.body) && {
          content: next.body.text,
          formatted_content: next.body.content,
        }),
        ...(next.notes !== post.notes && { notes: next.notes }),
      };
      if (Object.keys(changes).length === 0) return;
      await updateUserGroupPost(wsId, groupId, postId, changes);
      toast.success(t('common.saved'));
      await queryClient.invalidateQueries({
        queryKey: ['group-posts', wsId, groupId],
      });
      router.refresh();
    },
    onSuccess: () => setDraft(null),
    onError: () => {
      toast.error(t('ws-user-groups.post_save_failed'));
    },
  });

  if (!draft) {
    return (
      <section aria-labelledby="post-title" className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h2
            className="wrap-anywhere min-w-0 font-semibold text-xl"
            id="post-title"
          >
            {post.title.trim() || t('common.unknown')}
          </h2>
          {canUpdate && (
            <Button onClick={() => setDraft(post)} size="sm" variant="outline">
              <Pencil className="size-4" />
              {t('ws-user-groups.edit_post')}
            </Button>
          )}
        </div>
        {post.body.text.trim() ? (
          <PostTextView {...post.body} wsId={wsId} />
        ) : (
          <p className="text-muted-foreground text-sm">{t('common.empty')}</p>
        )}
        {post.notes.trim() && (
          <div className="text-sm">
            <h3 className="font-medium">{t('post-email-data-table.notes')}</h3>
            <p className="wrap-anywhere whitespace-pre-wrap text-muted-foreground">
              {post.notes}
            </p>
          </div>
        )}
      </section>
    );
  }

  const tooLong =
    draft.title.length > MAX_NAME_LENGTH ||
    draft.notes.length > MAX_MEDIUM_TEXT_LENGTH;
  const change = (next: Partial<Fields>) =>
    setDraft((all) => all && { ...all, ...next });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!(save.isPending || blocked || tooLong)) save.mutate(draft);
  };
  const limitMessage = t('ws-user-groups.shorten_field');

  return (
    <form
      aria-label={t('ws-user-groups.edit_post')}
      className="space-y-4"
      onSubmit={submit}
    >
      {!canApprove && (
        <p className="text-sm text-warning">
          {t('ws_post_details.post_approval_warning')}
        </p>
      )}
      <fieldset className="grid gap-4" disabled={save.isPending}>
        <PostInputField
          id="post-title-field"
          label={t('post-email-data-table.post_title')}
          limitMessage={limitMessage}
          maxLength={MAX_NAME_LENGTH}
          name="title"
          onChange={(event) => change({ title: event.target.value })}
          placeholder={t('post-email-data-table.post_title_placeholder')}
          value={draft.title}
        />
        <PostTextEditor
          disabled={save.isPending}
          label={t('post-email-data-table.post_content')}
          limit={MAX_LONG_TEXT_LENGTH}
          onBlocked={setBlocked}
          onChange={(body) => change({ body })}
          value={draft.body}
          wsId={wsId}
        />
        <PostTextareaField
          id="post-notes-field"
          label={t('post-email-data-table.notes')}
          limitMessage={limitMessage}
          maxLength={MAX_MEDIUM_TEXT_LENGTH}
          name="notes"
          onChange={(event) => change({ notes: event.target.value })}
          placeholder={t('post-email-data-table.notes_placeholder')}
          value={draft.notes}
        />
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={save.isPending || blocked || tooLong}
          size="sm"
          type="submit"
        >
          {save.isPending ? t('common.saving') : t('common.save')}
        </Button>
        <Button
          disabled={save.isPending}
          onClick={() => setDraft(null)}
          size="sm"
          type="button"
          variant="ghost"
        >
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  );
}
