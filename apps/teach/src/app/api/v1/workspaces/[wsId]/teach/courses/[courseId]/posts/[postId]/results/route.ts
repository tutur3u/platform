import {
  cancelQueuedPostEmails,
  withCheckApprovalReset,
} from '@tuturuuu/users-core/lib/post-approval-reset';
import {
  getExistingPostCheckStates,
  recordPostCheckChanges,
} from '@tuturuuu/users-core/lib/post-check-audit';
import { validatePostCheckParticipants } from '@tuturuuu/users-core/lib/post-check-participants';
import {
  resolveHomeworkChecks,
  upsertPostChecks,
} from '@tuturuuu/users-core/lib/post-check-write';
import { HomeworkResultsSchema } from '@tuturuuu/users-core/lib/post-homework';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withSessionAuth } from '@/lib/api-auth';
import {
  badRequest,
  readBody,
  resolveTeachCourse,
  serverError,
  TEACH_MARKING,
} from '@/lib/teach-course-request';

const ParamsSchema = z.object({
  courseId: z.guid(),
  postId: z.guid(),
  wsId: z.string().min(1),
});
const ResultsSchema = z
  .array(
    z.strictObject({
      homework_results: HomeworkResultsSchema,
      is_completed: z.boolean(),
      notes: z
        .string()
        .trim()
        .max(512)
        .transform((text) => text || null)
        .nullable(),
      user_id: z.guid(),
    })
  )
  .min(1)
  .max(200)
  .refine(
    (results) =>
      new Set(results.map((result) => result.user_id)).size === results.length
  );
type Result = z.output<typeof ResultsSchema>[number];

/** Nothing ticked, marked or written: the student has no result. */
const isBlank = (result: Result) =>
  !result.is_completed &&
  !result.notes &&
  Object.values(result.homework_results).every(
    (item) => !item.completed && item.score === null
  );

/**
 * Save the marks and feedback of one or more students. They stay with staff
 * until the results are approved in Contacts.
 */
export const PUT = withSessionAuth(async (request, context, params) => {
  const body = await readBody(request, ResultsSchema);
  if (body instanceof NextResponse) return body;
  const scope = await resolveTeachCourse({
    context,
    params,
    permission: 'update_user_groups_posts',
    schema: ParamsSchema,
  });
  if (scope instanceof NextResponse) return scope;
  const { access } = scope;
  const { courseId, postId } = scope.params;
  const { normalizedWsId: wsId, sbAdmin } = access;

  const { data: post, error: postError } = await sbAdmin
    .schema('private')
    .from('user_group_posts')
    .select('id')
    .eq('id', postId)
    .eq('group_id', courseId)
    .maybeSingle();
  if (postError) return serverError('Error fetching post', postError);
  if (!post) {
    return NextResponse.json({ message: 'Post not found' }, { status: 404 });
  }

  const userIds = body.data.map((result) => result.user_id);
  const participantError = await validatePostCheckParticipants({
    groupId: courseId,
    postId,
    sbAdmin,
    userIds,
    wsId,
  });
  if (participantError) {
    return NextResponse.json(
      { message: participantError.message },
      { status: participantError.status }
    );
  }

  try {
    // Without results the tick is kept as it is: students tick it in Learn.
    const { checks, error } = await resolveHomeworkChecks(
      sbAdmin,
      postId,
      body.data.map(({ homework_results, ...result }) => ({
        ...result,
        ...(Object.keys(homework_results).length > 0
          ? { homework_results }
          : {}),
      }))
    );
    if (error) throw error;
    if (!checks) return badRequest('A mark does not fit its homework item');

    const before = await getExistingPostCheckStates(sbAdmin, postId, userIds);
    // A cleared result is removed, so it is not shown as homework not done. One
    // that was already emailed stays, with nothing in it.
    const blank = new Set(
      body.data.filter(isBlank).map((result) => result.user_id)
    );
    const removed = new Set<string>();
    if (blank.size > 0) {
      const { data, error: removeError } = await sbAdmin
        .schema('private')
        .from('user_group_post_checks')
        .delete()
        .eq('post_id', postId)
        .is('email_id', null)
        .in('user_id', [...blank])
        .select('user_id');
      if (removeError) throw removeError;
      for (const { user_id } of data) removed.add(user_id);
      if (removed.size > 0) {
        await cancelQueuedPostEmails(sbAdmin, postId, [...removed]);
      }
    }
    const kept = checks.filter(
      ({ user_id }) =>
        !blank.has(user_id) || (before.has(user_id) && !removed.has(user_id))
    );

    const writes = await withCheckApprovalReset(
      sbAdmin,
      { always: true, canApprove: access.can('approve_posts'), postId, wsId },
      kept
    );
    const { error: writeError } = await upsertPostChecks(
      sbAdmin,
      writes.map((check) => ({ ...check, post_id: postId }))
    );
    if (writeError) throw writeError;

    const after = new Map(
      kept.map((check) => [check.user_id, check.is_completed])
    );
    await recordPostCheckChanges(sbAdmin, {
      changedBy: context.user.id,
      changes: userIds.map((user_id) => ({
        new_is_completed: after.get(user_id) ?? null,
        previous_is_completed: before.get(user_id) ?? null,
        user_id,
      })),
      postId,
    });
  } catch (error) {
    return serverError('Error saving results', error);
  }
  return NextResponse.json({ message: 'success' });
}, TEACH_MARKING);
