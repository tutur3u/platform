import { markingReady } from '@/lib/marking-ready';
import { getTeachActorWorkspaceUserId } from '@tuturuuu/education-core/teach/api';
import {
  readHomeworkItems,
  readHomeworkResults,
} from '@tuturuuu/users-core/lib/post-homework';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withSessionAuth } from '@/lib/api-auth';
import { PostPayloadSchema, withMaxScore } from '@/lib/post-max-score';
import {
  badRequest,
  readBody,
  resolveTeachCourse,
  serverError,
  TEACH_READ,
  TEACH_WRITE,
} from '@/lib/teach-course-request';

const ParamsSchema = z.object({
  courseId: z.guid(),
  postId: z.guid(),
  wsId: z.string().min(1),
});
const EditPostSchema = PostPayloadSchema.extend({ version: z.guid() }).refine(
  (payload) => Object.keys(payload).length > 1
);

const notFound = () =>
  NextResponse.json({ message: 'Post not found' }, { status: 404 });

export const GET = withSessionAuth(async (_request, context, params) => {
  const scope = await resolveTeachCourse({
    context,
    params,
    permission: 'view_user_groups_posts',
    schema: ParamsSchema,
  });
  if (scope instanceof NextResponse) return scope;
  if (!(await markingReady(scope.access.sbAdmin))) {
    return NextResponse.json(
      { message: 'Marking unavailable', code: 'marking_pending' },
      { status: 503 }
    );
  }
  const { courseId, postId } = scope.params;
  const privateDb = scope.access.sbAdmin.schema('private');

  const { data: post, error } = await privateDb
    .from('user_group_posts')
    .select(
      'id, title, content, created_at, post_approval_status, homework_content, mark_version'
    )
    .eq('id', postId)
    .eq('group_id', courseId)
    .maybeSingle();
  if (error) return serverError('Error fetching post', error);
  if (!post) return notFound();

  const { data: results, error: resultsError } = await privateDb
    .from('user_group_post_checks')
    .select(
      'user_id, is_completed, notes, homework_results, approval_status, mark_version'
    )
    .eq('post_id', postId);
  if (resultsError) return serverError('Error fetching results', resultsError);

  return NextResponse.json({
    permissions: { update: scope.access.can('update_user_groups_posts') },
    post: {
      ...post,
      homework_content: readHomeworkItems(post.homework_content),
    },
    results: results.map((result) => ({
      ...result,
      homework_results: readHomeworkResults(result.homework_results),
    })),
  });
}, TEACH_READ);

export const PATCH = withSessionAuth(async (request, context, params) => {
  const body = await readBody(request, EditPostSchema);
  if (body instanceof NextResponse) return body;
  const scope = await resolveTeachCourse({
    context,
    params,
    permission: 'update_user_groups_posts',
    schema: ParamsSchema,
  });
  if (scope instanceof NextResponse) return scope;
  if (!(await markingReady(scope.access.sbAdmin))) {
    return NextResponse.json(
      { message: 'Marking unavailable', code: 'marking_pending' },
      { status: 503 }
    );
  }
  const { access } = scope;
  const { courseId, postId } = scope.params;
  const privateDb = access.sbAdmin.schema('private');

  const { data: saved, error } = await privateDb
    .from('user_group_posts')
    .select('title, content, homework_content, mark_version')
    .eq('id', postId)
    .eq('group_id', courseId)
    .maybeSingle();
  if (error) return serverError('Error fetching post', error);
  if (!saved) return notFound();

  const { max_score: maxScore, version, ...fields } = body.data;
  if (version !== saved.mark_version) {
    return NextResponse.json(
      { message: 'Post changed', code: 'post_changed' },
      { status: 409 }
    );
  }
  let items = readHomeworkItems(saved.homework_content);
  if (fields.title !== undefined && items[0]?.title === saved.title) {
    items = [{ ...items[0], title: fields.title }, ...items.slice(1)];
  }
  if (maxScore !== undefined) {
    const title = fields.title ?? saved.title ?? '';
    const next = title ? withMaxScore(items, title, maxScore) : null;
    if (!next) return badRequest('This post has no single mark');
    items = next;
  }

  try {
    const updatedBy = await getTeachActorWorkspaceUserId({
      db: access.sbAdmin,
      platformUserId: context.user.id,
      wsId: access.normalizedWsId,
    });
    if (!updatedBy)
      return NextResponse.json(
        { message: 'Teacher unavailable' },
        { status: 403 }
      );
    const { error: updateError } = await privateDb.rpc('edit_teach_post', {
      p_ws_id: access.normalizedWsId,
      p_group_id: courseId,
      p_post_id: postId,
      p_actor: updatedBy,
      p_can_approve: access.can('approve_posts'),
      p_expected: version,
      p_patch: {
        ...fields,
        ...(maxScore !== undefined ||
        (fields.title !== undefined && items[0]?.title === fields.title)
          ? { homework_content: items }
          : {}),
      },
    });
    if (updateError?.code === 'PT409') {
      return NextResponse.json(
        {
          code:
            updateError.message === 'mark_above_maximum'
              ? 'mark_above_maximum'
              : 'post_changed',
          message: 'Post or marks changed. Reload before saving.',
        },
        { status: 409 }
      );
    }
    if (updateError) throw updateError;
    return NextResponse.json({ message: 'success' });
  } catch (updateError) {
    return serverError('Error updating post', updateError);
  }
}, TEACH_WRITE);

export const DELETE = withSessionAuth(async (_request, context, params) => {
  const scope = await resolveTeachCourse({
    context,
    params,
    permission: 'delete_user_groups_posts',
    schema: ParamsSchema,
  });
  if (scope instanceof NextResponse) return scope;
  if (!(await markingReady(scope.access.sbAdmin))) {
    return NextResponse.json(
      { message: 'Marking unavailable', code: 'marking_pending' },
      { status: 503 }
    );
  }

  const { data, error } = await scope.access.sbAdmin
    .schema('private')
    .from('user_group_posts')
    .delete()
    .eq('id', scope.params.postId)
    .eq('group_id', scope.params.courseId)
    .select('id')
    .maybeSingle();
  if (error) return serverError('Error deleting post', error);
  return data ? NextResponse.json({ message: 'success' }) : notFound();
}, TEACH_WRITE);
