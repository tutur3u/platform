'use client';

import { useMutation } from '@tanstack/react-query';
import type { WikiComment } from '@tuturuuu/internal-api/wiki';
import { Button } from '@tuturuuu/ui/button';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { Textarea } from '@tuturuuu/ui/textarea';
import { MAX_WIKI_COMMENT_CHARS } from '@tuturuuu/wiki-core/source/schemas';
import { useTranslations } from 'next-intl';
import { type FormEvent, type KeyboardEvent, useState } from 'react';
import type { WikiCommentsTarget } from './wiki-page-comments';
import { wikiClient } from './wiki-queries';

export function WikiCommentComposer({
  target,
  onCreated,
}: {
  target: WikiCommentsTarget;
  onCreated: (comment: WikiComment) => void;
}) {
  const t = useTranslations('wiki.comments');
  const [body, setBody] = useState('');
  const add = useMutation({
    mutationFn: (text: string) =>
      wikiClient(target.wsId).addComment(target.spaceSlug, target.path, text),
    onSuccess: ({ comment }) => {
      setBody('');
      onCreated(comment);
    },
    onError: () => toast.error(t('post_failed')),
  });
  const text = body.trim();
  const canSubmit = text.length > 0 && !add.isPending;
  const nearLimit = body.length >= MAX_WIKI_COMMENT_CHARS * 0.9;

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (canSubmit) add.mutate(text);
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) submit();
  };

  return (
    <form className="space-y-2" onSubmit={submit}>
      <Label className="sr-only" htmlFor="wiki-comment-body">
        {t('label')}
      </Label>
      <Textarea
        disabled={add.isPending}
        id="wiki-comment-body"
        maxLength={MAX_WIKI_COMMENT_CHARS}
        onChange={(event) => setBody(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={t('placeholder')}
        rows={3}
        value={body}
      />
      <div className="flex flex-wrap items-center justify-end gap-2">
        {nearLimit && (
          <p
            aria-live="polite"
            className="me-auto text-muted-foreground text-xs tabular-nums"
          >
            {t('count', { count: body.length, max: MAX_WIKI_COMMENT_CHARS })}
          </p>
        )}
        <Button disabled={!canSubmit} size="sm" type="submit">
          {t('submit')}
        </Button>
      </div>
    </form>
  );
}
