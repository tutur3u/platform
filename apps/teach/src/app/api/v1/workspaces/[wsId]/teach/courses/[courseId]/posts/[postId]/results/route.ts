import {
  cancelQueuedPostEmails,
  withCheckApprovalReset,
} from '@tuturuuu/users-core/lib/post-approval-reset';
import { recordPostCheckChanges } from '@tuturuuu/users-core/lib/post-check-audit';
import { validatePostCheckParticipants } from '@tuturuuu/users-core/lib/post-check-participants';
import {
  resolveHomeworkChecks,
  upsertPostChecks,
} from '@tuturuuu/users-core/lib/post-check-write';
import {
  type HomeworkResults,
  HomeworkResultsSchema,
  readHomeworkResults,
} from '@tuturuuu/users-core/lib/post-homework';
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
/** An omitted field, or an item left out of the results, keeps what is saved. */
const ResultsSchema = z
  .array(
    z.strictObject({
      homework_results: HomeworkResultsSchema.optional(),
      is_completed: z.boolean().optional(),
      notes: z
        .string()
        .trim()
        .max(2000)
        .transform((text) => text || null)
        .nullable()
        .optional(),
      user_id: z.guid(),
    })
  )
  .min(1)
  .max(200)
  .refine(
    (results) =>
      new Set(results.map((result) => result.user_id)).size === results.length
  );
type Result = {
  homework_results: HomeworkResults;
  is_completed: boolean;
  notes: string | null;
};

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
    // Read now rather than taken from the page, which can be older than what a
    // colleague saved or the student ticked in Learn.
    const { data: rows, error: savedError } = await sbAdmin
      .schema('private')
      .from('user_group_post_checks')
      .select('user_id, is_completed, notes, homework_results')
      .eq('post_id', postId)
      .in('user_id', userIds);
    if (savedError) throw savedError;
    const saved = new Map(rows.map((row) => [row.user_id, row]));
    const before = new Map(rows.map((row) => [row.user_id, row.is_completed]));
    const merged = body.data.map((change) => {
      const row = saved.get(change.user_id);
      return {
        homework_results: {
          ...readHomeworkResults(row?.homework_results),
          ...change.homework_results,
        },
        is_completed: change.is_completed ?? row?.is_completed ?? false,
        notes: change.notes === undefined ? (row?.notes ?? null) : change.notes,
        user_id: change.user_id,
      };
    });
    const { checks, error } = await resolveHomeworkChecks(
      sbAdmin,
      postId,
      merged.map(({ homework_results, is_completed, user_id }, index) => {
        const change = body.data[index];
        return {
          is_completed,
          user_id,
          ...(change?.notes === undefined ? {} : { notes: change.notes }),
          // Without new results the tick stays as it is.
          ...(change?.homework_results ? { homework_results } : {}),
        };
      })
    );
    if (error) throw error;
    if (!checks) return badRequest('A mark does not fit its homework item');

    // A cleared result is removed, so it is not shown as homework not done. One
    // that was already emailed stays, with nothing in it.
    const blank = new Set(
      merged
        // New results decide the tick, so a cleared mark clears it too.
        .map((result, index) => ({
          ...result,
          is_completed: checks[index]?.is_completed ?? result.is_completed,
        }))
        .filter(isBlank)
        .map((result) => result.user_id)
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
