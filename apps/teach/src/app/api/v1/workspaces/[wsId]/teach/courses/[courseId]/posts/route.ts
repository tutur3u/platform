import { markingReady } from '@/lib/marking-ready';
import { getTeachActorWorkspaceUserId } from '@tuturuuu/education-core/teach/api';
import { readHomeworkItems } from '@tuturuuu/users-core/lib/post-homework';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withSessionAuth } from '@/lib/api-auth';
import { PostPayloadSchema, withMaxScore } from '@/lib/post-max-score';
import {
  readBody,
  resolveTeachCourse,
  serverError,
  TEACH_READ,
  TEACH_WRITE,
} from '@/lib/teach-course-request';

const ParamsSchema = z.object({
  courseId: z.guid(),
  wsId: z.string().min(1),
});
const CreatePostSchema = PostPayloadSchema.required({ title: true });

export const GET = withSessionAuth(async (request, context, params) => {
  const scope = await resolveTeachCourse({
    context,
    params,
    permission: 'view_user_groups_posts',
    schema: ParamsSchema,
  });
  if (scope instanceof NextResponse) return scope;
  const { access } = scope;
  const { courseId } = scope.params;

  const limit = Math.min(
    Math.max(
      Number.parseInt(request.nextUrl.searchParams.get('limit') ?? '20', 10) ||
        20,
      1
    ),
    100
  );
  const cursor = request.nextUrl.searchParams.get('cursor');
  const privateDb = access.sbAdmin.schema('private');
  let query = privateDb
    .from('user_group_posts')
    .select('*', { count: 'exact' })
    .eq('group_id', courseId)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (cursor) query = query.lt('created_at', cursor);

  const ready = await markingReady(access.sbAdmin);
  const [{ count, data, error }, progress] = await Promise.all([
    query,
    ready
      ? privateDb.rpc('user_group_post_marking_progress', {
          p_group_id: courseId,
        })
      : { data: [], error: null },
  ]);
  if (error) return serverError('Error fetching posts', error);
  if (progress.error) {
    return serverError('Error fetching marking progress', progress.error);
  }

  const marked = new Map(
    progress.data.map((entry) => [entry.post_id, entry.marked])
  );
  return NextResponse.json({
    markingReady: ready,
    count: count ?? 0,
    data: data.map((post) => ({
      ...post,
      homework_content: readHomeworkItems(post.homework_content),
      marked: marked.get(post.id) ?? 0,
    })),
    nextCursor:
      data.length === limit ? (data.at(-1)?.created_at ?? null) : null,
    permissions: {
      create: access.can('create_user_groups_posts'),
      delete: access.can('delete_user_groups_posts'),
      update: access.can('update_user_groups_posts'),
    },
  });
}, TEACH_READ);

export const POST = withSessionAuth(async (request, context, params) => {
  const body = await readBody(request, CreatePostSchema);
  if (body instanceof NextResponse) return body;
  const scope = await resolveTeachCourse({
    context,
    params,
    permission: 'create_user_groups_posts',
    schema: ParamsSchema,
  });
  if (scope instanceof NextResponse) return scope;
  const { access } = scope;

  const actorId = await getTeachActorWorkspaceUserId({
    db: access.sbAdmin,
    platformUserId: context.user.id,
    wsId: access.normalizedWsId,
  });
  const { data: approval, error: approvalError } = await access.sbAdmin
    .from('workspace_configs')
    .select('value')
    .eq('ws_id', access.normalizedWsId)
    .eq('id', 'ENABLE_POST_APPROVAL')
    .maybeSingle();
  if (approvalError) {
    return serverError('Error resolving post approval settings', approvalError);
  }

  const { max_score: maxScore = null, ...fields } = body.data;
  const { data, error } = await access.sbAdmin
    .schema('private')
    .from('user_group_posts')
    .insert({
      ...fields,
      creator_id: actorId,
      group_id: scope.params.courseId,
      homework_content: withMaxScore([], fields.title, maxScore) ?? [],
      updated_by: actorId,
      ...((approval?.value ?? 'true') === 'true'
        ? {}
        : {
            approved_at: new Date().toISOString(),
            approved_by: actorId,
            post_approval_status: 'APPROVED',
          }),
    })
    .select('id')
    .single();
  if (error) return serverError('Error creating post', error);
  return NextResponse.json(data);
}, TEACH_WRITE);
