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
import { useWorkspaceActor } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { toast } from '@tuturuuu/ui/sonner';
import {
  WikiMarkdown,
  wikiPageHrefFactory,
} from '@tuturuuu/ui/wiki/wiki-markdown';
import { cn } from '@tuturuuu/utils/format';
import Link from '@tuturuuu/start-bridge/next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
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
  const actorScope = useWorkspaceActor();
  const mountedRef = useRef(true);
  const [confirming, setConfirming] = useState(false);
  const client = wikiClient(target.wsId);
  const { spaceSlug, path } = target;
  const resolved = comment.resolved_at !== null;
  const created = new Date(comment.created_at);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const isScopeActive = (scope: typeof actorScope) => {
    if (!mountedRef.current) return false;
    if (scope) {
      try {
        scope.assertActive();
      } catch {
        return false;
      }
    }
    return true;
  };

  const resolve = useMutation({
    onMutate: () => ({ scope: actorScope }),
    mutationFn: async () => {
      const capturedScope = actorScope;
      capturedScope?.assertActive();
      const result = await client.setCommentResolved(
        spaceSlug,
        path,
        comment.id,
        !resolved
      );
      capturedScope?.assertActive();
      return { comment: result.comment, scope: capturedScope };
    },
    onSuccess: ({ comment: updated, scope }) => {
      if (!isScopeActive(scope)) return;
      onUpdated(updated);
    },
    onError: (_error, _vars, context) => {
      if (!isScopeActive(context?.scope ?? actorScope)) return;
      toast.error(t('update_failed'));
    },
  });
  const remove = useMutation({
    onMutate: () => ({ scope: actorScope }),
    mutationFn: async () => {
      const capturedScope = actorScope;
      capturedScope?.assertActive();
      await client.deleteComment(spaceSlug, path, comment.id);
      capturedScope?.assertActive();
      return capturedScope;
    },
    onSuccess: (scope) => {
      if (!isScopeActive(scope)) return;
      setConfirming(false);
      onDeleted();
    },
    onError: (_error, _vars, context) => {
      if (!isScopeActive(context?.scope ?? actorScope)) return;
      toast.error(t('delete_failed'));
    },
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
