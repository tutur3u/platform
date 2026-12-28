'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, FileText, Plus, Search } from '@tuturuuu/icons';
import {
  deleteWorkspaceCoursePost,
  listWorkspaceCoursePosts,
  type TeachPost,
  type TeachPostList,
} from '@tuturuuu/internal-api';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { Toggle } from '@tuturuuu/ui/toggle';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import { LEARN_APP_URL } from '@/constants/common';
import { Link } from '@/i18n/navigation';
import { ConfirmDeleteDialog } from './marking/confirm-delete-dialog';
import { ItemMenu } from './marking/item-menu';
import { searchable } from './marking/mark-format';
import { PostDialog } from './marking/post-dialog';
import { MarkingError, MarkingSkeleton } from './marking/query-states';
import { postsKey, useStudents } from './marking/use-marking-data';

const PAGE_SIZE = 100;
const MAX_PAGES = 10;

/** Every post of the class, so the search covers all of them. */
async function listAllPosts(wsId: string, courseId: string) {
  let list = await listWorkspaceCoursePosts(wsId, courseId, {
    limit: PAGE_SIZE,
  });
  for (let page = 1; list.nextCursor && page < MAX_PAGES; page += 1) {
    const next: TeachPostList = await listWorkspaceCoursePosts(wsId, courseId, {
      cursor: list.nextCursor,
      limit: PAGE_SIZE,
    });
    list = { ...next, data: [...list.data, ...next.data] };
  }
  return list;
}

type OpenDialog =
  | { kind: 'add' }
  | { kind: 'delete' | 'edit'; post: TeachPost }
  | null;

export function PostsPanel({
  courseId,
  wsId,
}: {
  courseId: string;
  wsId: string;
}) {
  const t = useTranslations('teachMarking');
  const format = useFormatter();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [onlyUnmarked, setOnlyUnmarked] = useState(false);
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const studentsQuery = useStudents(wsId, courseId);
  const postsQuery = useQuery({
    queryFn: () => listAllPosts(wsId, courseId),
    queryKey: postsKey(wsId, courseId),
  });
  const remove = useMutation({
    mutationFn: (post: TeachPost) =>
      deleteWorkspaceCoursePost(wsId, courseId, post.id),
    onError: () => toast.error(t('delete_error')),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: postsKey(wsId, courseId) }),
    onSuccess: () => setDialog(null),
  });

  if (studentsQuery.isPending || postsQuery.isPending) {
    return <MarkingSkeleton />;
  }
  if (!studentsQuery.data || !postsQuery.data) {
    return (
      <MarkingError
        onRetry={() => {
          void studentsQuery.refetch();
          void postsQuery.refetch();
        }}
      />
    );
  }

  const total = studentsQuery.data.length;
  const { data: posts, permissions, markingReady = false } = postsQuery.data;
  const wanted = searchable(search);
  const shown = posts.filter(
    (post) =>
      searchable(`${post.title ?? ''} ${post.content ?? ''}`).includes(
        wanted
      ) &&
      (!onlyUnmarked || post.marked < total)
  );
  const nameOf = (post: TeachPost) => post.title || t('untitled_post');
  const addButton = permissions.create ? (
    <Button onClick={() => setDialog({ kind: 'add' })}>
      <Plus aria-hidden className="size-4" />
      {t('add_post')}
    </Button>
  ) : undefined;

  return (
    <section className="space-y-3">
      {posts.length === 0 ? (
        <div className="rounded-lg border border-border">
          <Empty
            action={addButton}
            description={t('no_posts_body')}
            headingLevel={2}
            icon={FileText}
            title={t('no_posts')}
          />
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-52 flex-1">
              <Input
                aria-label={t('search_posts')}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t('search_posts')}
                startAdornment={<Search />}
                type="search"
                value={search}
              />
            </div>
            <Toggle
              onPressedChange={setOnlyUnmarked}
              pressed={onlyUnmarked}
              variant="outline"
            >
              {t('not_finished')}
            </Toggle>
            <Button asChild variant="ghost">
              <a
                href={`${LEARN_APP_URL}/${wsId}/assignments`}
                rel="noreferrer"
                target="_blank"
              >
                <ExternalLink aria-hidden className="size-4" />
                {t('open_learn')}
              </a>
            </Button>
            {addButton}
          </div>
          {shown.length === 0 ? (
            <div className="rounded-lg border border-border">
              <Empty
                announce
                compact
                icon={Search}
                title={t('no_matching_posts')}
              />
            </div>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {shown.map((post) => {
                const href = `/${wsId}/assignments/${post.id}?course=${courseId}`;
                return (
                  <li
                    className="flex items-center gap-3 px-4 py-3"
                    key={post.id}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        {markingReady ? (
                          <Link
                            className="wrap-anywhere rounded-sm font-medium underline-offset-4 hover:underline"
                            href={href}
                          >
                            {nameOf(post)}
                          </Link>
                        ) : (
                          <span>{nameOf(post)}</span>
                        )}
                        {(post.post_approval_status === 'PENDING' ||
                          post.post_approval_status === 'REJECTED') && (
                          <Badge variant="secondary">
                            {t(`approval.${post.post_approval_status}`)}
                          </Badge>
                        )}
                      </div>
                      <p className="truncate text-muted-foreground text-sm">
                        {format.dateTime(new Date(post.created_at), {
                          day: '2-digit',
                          month: '2-digit',
                          year: 'numeric',
                        })}
                        {post.content && ` · ${post.content}`}
                      </p>
                    </div>
                    {markingReady && (
                      <>
                        <span className="shrink-0 text-muted-foreground text-sm tabular-nums">
                          {total > 0 && post.marked >= total
                            ? t('all_marked')
                            : t('progress', { marked: post.marked, total })}
                        </span>
                        <ItemMenu
                          href={href}
                          name={nameOf(post)}
                          onDelete={
                            permissions.delete
                              ? () => setDialog({ kind: 'delete', post })
                              : undefined
                          }
                          onEdit={
                            permissions.update
                              ? () => setDialog({ kind: 'edit', post })
                              : undefined
                          }
                        />
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
      {(dialog?.kind === 'add' || dialog?.kind === 'edit') && (
        <PostDialog
          courseId={courseId}
          onClose={() => setDialog(null)}
          post={dialog.kind === 'edit' ? dialog.post : undefined}
          wsId={wsId}
        />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDeleteDialog
          description={t('delete_post_body', { marked: dialog.post.marked })}
          name={nameOf(dialog.post)}
          onClose={() => setDialog(null)}
          onConfirm={() => remove.mutate(dialog.post)}
          pending={remove.isPending}
        />
      )}
    </section>
  );
}
