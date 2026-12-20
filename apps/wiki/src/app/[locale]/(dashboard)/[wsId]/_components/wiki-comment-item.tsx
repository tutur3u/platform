'use client';

import { useMutation } from '@tanstack/react-query';
import { CircleCheck, Ellipsis, RotateCcw, Trash2 } from '@tuturuuu/icons';
import type { WikiComment } from '@tuturuuu/internal-api/wiki';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { toast } from '@tuturuuu/ui/sonner';
import {
  WikiMarkdown,
  wikiPageHrefFactory,
} from '@tuturuuu/ui/wiki/wiki-markdown';
import { cn } from '@tuturuuu/utils/format';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import { WikiCommentDeleteDialog } from './wiki-comment-delete-dialog';
import type { WikiCommentsTarget } from './wiki-page-comments';
import { wikiClient } from './wiki-queries';

export function WikiCommentItem({
  target,
  comment,
  canResolve,
  canDelete,
  now,
  onUpdated,
  onDeleted,
}: {
  target: WikiCommentsTarget;
  comment: WikiComment;
  canResolve: boolean;
  canDelete: boolean;
  now: number;
  onUpdated: (comment: WikiComment) => void;
  onDeleted: () => void;
}) {
  const t = useTranslations('wiki.comments');
  const format = useFormatter();
  const [confirming, setConfirming] = useState(false);
  const client = wikiClient(target.wsId);
  const { spaceSlug, path } = target;
  const resolved = comment.resolved_at !== null;
  const created = new Date(comment.created_at);

  const resolve = useMutation({
    mutationFn: () =>
      client.setCommentResolved(spaceSlug, path, comment.id, !resolved),
    onSuccess: (result) => onUpdated(result.comment),
    onError: () => toast.error(t('update_failed')),
  });
  const remove = useMutation({
    mutationFn: () => client.deleteComment(spaceSlug, path, comment.id),
    onSuccess: () => {
      setConfirming(false);
      onDeleted();
    },
    onError: () => toast.error(t('delete_failed')),
  });

  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex items-center gap-2">
        <span className="min-w-0 truncate font-medium text-sm">
          {comment.author.name ?? t('unknown_member')}
        </span>
        <time
          className="shrink-0 text-muted-foreground text-xs"
          dateTime={comment.created_at}
          title={format.dateTime(created, {
            dateStyle: 'medium',
            timeStyle: 'short',
          })}
        >
          {format.relativeTime(created, now)}
        </time>
        {resolved && <Badge variant="success">{t('resolved')}</Badge>}
        {(canResolve || canDelete) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                aria-label={t('actions')}
                className="ml-auto size-8 shrink-0"
                disabled={resolve.isPending || remove.isPending}
                size="icon"
                variant="ghost"
              >
                <Ellipsis aria-hidden className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {canResolve && (
                <DropdownMenuItem onSelect={() => resolve.mutate()}>
                  {resolved ? (
                    <RotateCcw aria-hidden className="size-4" />
                  ) : (
                    <CircleCheck aria-hidden className="size-4" />
                  )}
                  {resolved ? t('reopen') : t('resolve')}
                </DropdownMenuItem>
              )}
              {canDelete && (
                <DropdownMenuItem
                  onSelect={() => setConfirming(true)}
                  variant="destructive"
                >
                  <Trash2 aria-hidden className="size-4" />
                  {t('delete')}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <WikiMarkdown
        // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
        className={cn(resolved && 'text-muted-foreground')}
        hrefForPage={wikiPageHrefFactory(target.wikiBase, spaceSlug)}
        internalPrefixes={[`${target.wikiBase}/`, `${target.assetPrefix}/`]}
        linkComponent={Link}
        markdown={comment.body_md}
        spaceSlug={spaceSlug}
        variant="compact"
      />
      <WikiCommentDeleteDialog
        busy={remove.isPending}
        onConfirm={() => remove.mutate()}
        onOpenChange={setConfirming}
        open={confirming}
      />
    </li>
  );
}
