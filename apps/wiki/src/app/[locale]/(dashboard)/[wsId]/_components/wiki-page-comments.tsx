'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquare } from '@tuturuuu/icons';
import type { WikiComment } from '@tuturuuu/internal-api/wiki';
import { Empty } from '@tuturuuu/ui/empty';
import { useWorkspaceActor } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { WikiCommentComposer } from './wiki-comment-composer';
import { WikiCommentItem } from './wiki-comment-item';
import { wikiClient, wikiKeys } from './wiki-queries';
import { useWikiSpaceSidebar } from './wiki-space-context';

export interface WikiCommentsTarget {
  wsId: string;
  spaceSlug: string;
  path: string;
  /** App path prefix for rendered links, e.g. `/<ws>/wiki`. */
  wikiBase: string;
  /** Extra internal prefixes rendered images may use (Wiki assets). */
  assetPrefix: string;
}

/**
 * Discussion thread for one page. Rendered only for workspace members and
 * invited space members; the API enforces the same rule.
 */
export function WikiPageComments({
  target,
  initialComments,
  canEdit,
  canManage,
  now,
}: {
  target: WikiCommentsTarget;
  initialComments: WikiComment[];
  canEdit: boolean;
  canManage: boolean;
  /** Request time from the server, so relative times hydrate identically. */
  now: number;
}) {
  const t = useTranslations('wiki.comments');
  const queryClient = useQueryClient();
  const actorScope = useWorkspaceActor();
  const { actorId: sidebarActorId } = useWikiSpaceSidebar();
  const effectiveActorId =
    actorScope?.actorId?.trim() || sidebarActorId.trim() || undefined;
  const mountedRef = useRef(true);
  const liveActorRef = useRef(effectiveActorId);
  liveActorRef.current = effectiveActorId;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const isCurrentActorActive = (
    capturedScope: typeof actorScope,
    capturedActorId: string | undefined
  ) => {
    if (!mountedRef.current) return false;
    if (capturedScope) {
      try {
        capturedScope.assertActive();
      } catch {
        return false;
      }
    }
    return liveActorRef.current === capturedActorId;
  };

  const { wsId, spaceSlug, path } = target;
  const key = wikiKeys.comments(wsId, spaceSlug, path, effectiveActorId);
  const { data: comments = initialComments } = useQuery({
    queryKey: key,
    queryFn: async () => {
      actorScope?.assertActive();
      const result = await wikiClient(wsId).listComments(spaceSlug, path);
      actorScope?.assertActive();
      return result.comments;
    },
    initialData: initialComments,
    staleTime: 30_000,
  });
  const capturedScope = actorScope;
  const capturedActorId = effectiveActorId;
  const update = (change: (list: WikiComment[]) => WikiComment[]) => {
    if (!isCurrentActorActive(capturedScope, capturedActorId)) return;
    queryClient.setQueryData<WikiComment[]>(key, (list = []) => change(list));
  };

  return (
    <section
      aria-labelledby="wiki-comments-heading"
      className="mt-12 space-y-4 border-t pt-6"
    >
      <h2
        className="flex items-center gap-2 font-semibold text-base tracking-tight"
        id="wiki-comments-heading"
      >
        <MessageSquare aria-hidden className="size-4 text-muted-foreground" />
        {t('title')}
        {comments.length > 0 && (
          <span className="font-normal text-muted-foreground text-sm">
            {comments.length}
          </span>
        )}
      </h2>
      {comments.length === 0 ? (
        <Empty compact dashed icon={MessageSquare} title={t('empty')} />
      ) : (
        <ol className="divide-y rounded-lg border bg-card">
          {comments.map((comment) => (
            <WikiCommentItem
              canDelete={comment.author.is_self || canManage}
              canResolve={comment.author.is_self || canEdit}
              comment={comment}
              key={comment.id}
              now={now}
              onDeleted={() =>
                update((list) => list.filter((item) => item.id !== comment.id))
              }
              onUpdated={(next) =>
                update((list) =>
                  list.map((item) => (item.id === next.id ? next : item))
                )
              }
              target={target}
            />
          ))}
        </ol>
      )}
      <WikiCommentComposer
        onCreated={(comment) => update((list) => [...list, comment])}
        target={target}
      />
    </section>
  );
}
