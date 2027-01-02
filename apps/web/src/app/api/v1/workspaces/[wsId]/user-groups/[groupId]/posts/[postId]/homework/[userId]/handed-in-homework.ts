import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { CONTACTS_EDUCATION_EXTRAS } from '@tuturuuu/users-core/lib/education-extras';
import {
  HAND_IN_FILE_KINDS,
  HomeworkAnswersSchema,
  HomeworkReviewSchema,
} from '@tuturuuu/users-core/lib/homework-hand-in';
import { hasUserGroupPostInWorkspace } from '@tuturuuu/users-core/lib/user-groups/route-helpers';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { signMedia } from '@/lib/rich-media/files';

export type HandedInParams = {
  wsId: string;
  groupId: string;
  postId: string;
  userId: string;
};
type User = { id: string; email?: string | null };

const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
const refuse = (error: string, status: number) =>
  reply({ error, code: error }, status);

const moment = z.iso.datetime({ offset: true });
const ids = z.object({ groupId: z.guid(), postId: z.guid(), userId: z.guid() });
const marks = z.strictObject({
  submittedAt: moment,
  review: HomeworkReviewSchema,
});
const returned = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('returned'),
    returnedAt: moment,
    told: z.number().int(),
  }),
  z.strictObject({ status: z.enum(['missing', 'changed']) }),
]);

type Work = {
  db: TypedSupabaseClient;
  wsId: string;
  postId: string;
  contactId: string;
};

/** Runs for staff who hold the permission, on a post of that class. */
async function forWork(
  request: Request,
  user: User,
  params: HandedInParams,
  permission: 'view_user_groups_posts' | 'update_user_groups_posts',
  handle: (work: Work) => Promise<NextResponse>
) {
  if (!CONTACTS_EDUCATION_EXTRAS) return refuse('not_found', 404);
  const named = ids.safeParse(params);
  if (!named.success) return refuse('not_found', 404);
  const permissions = await getPermissions({
    wsId: params.wsId,
    user: { id: user.id, email: user.email ?? null },
    request,
  });
  if (!permissions) return refuse('not_found', 404);
  if (!permissions.containsPermission(permission)) {
    return refuse('forbidden', 403);
  }
  const { wsId } = permissions;
  const { groupId, postId, userId } = named.data;
  try {
    const db = await createAdminClient({ noCookie: true });
    const exists = await hasUserGroupPostInWorkspace({
      groupId,
      postId,
      sbAdmin: db,
      wsId,
    });
    return exists
      ? await handle({ db, wsId, postId, contactId: userId })
      : refuse('not_found', 404);
  } catch (error) {
    console.error('Handed in homework request failed', {
      code: (error as { code?: unknown }).code,
      name: error instanceof Error ? error.name : 'unknown',
      wsId,
    });
    return refuse('unavailable', 503);
  }
}

/** Every attempt of one student with its files and marks, newest first. */
export const readHandedIn = (
  request: Request,
  user: User,
  params: HandedInParams
) =>
  forWork(
    request,
    user,
    params,
    'view_user_groups_posts',
    async ({ contactId, db, postId, wsId }) => {
      const homework = db.schema('private');
      const { data: work, error } = await homework
        .from('homework_submissions')
        .select('id, answers_content, submitted_at, returned_at')
        .eq('ws_id', wsId)
        .eq('post_id', postId)
        .eq('contact_id', contactId)
        .not('submitted_at', 'is', null)
        .maybeSingle();
      if (error) throw error;
      if (!work?.submitted_at) return refuse('not_found', 404);
      const [past, stored] = await Promise.all([
        homework
          .from('homework_returns')
          .select('answers_content, submitted_at, review_content, returned_at')
          .eq('submission_id', work.id)
          .order('attempt', { ascending: false }),
        homework
          .from('homework_submission_files')
          .select('id, kind, path, mime, seconds')
          .eq('ws_id', wsId)
          .eq('post_id', postId)
          .eq('contact_id', contactId)
          .not('used_at', 'is', null),
      ]);
      if (past.error) throw past.error;
      if (stored.error) throw stored.error;

      const waiting =
        !work.returned_at ||
        new Date(work.returned_at) < new Date(work.submitted_at);
      const attempts = [
        ...(waiting
          ? [{ ...work, review_content: null, returned_at: null }]
          : []),
        ...past.data,
      ].map((attempt) => ({
        answers: HomeworkAnswersSchema.parse(attempt.answers_content),
        submittedAt: attempt.submitted_at,
        review: HomeworkReviewSchema.nullable().parse(attempt.review_content),
        returnedAt: attempt.returned_at,
      }));
      const named = new Set(
        attempts.flatMap(({ answers }) =>
          Object.values(answers).flatMap(({ files }) => files)
        )
      );
      const files = new Map(
        await Promise.all(
          stored.data
            .filter(({ id }) => named.has(id))
            .map(
              async ({ id, kind, mime, path, seconds }) =>
                [
                  id,
                  {
                    id,
                    kind: z.enum(HAND_IN_FILE_KINDS).parse(kind),
                    seconds,
                    // A file that cannot be reached leaves the rest readable.
                    url: await signMedia(wsId, path, mime).catch(() => null),
                  },
                ] as const
            )
        )
      );
      return reply({
        attempts: attempts.map(({ answers, ...attempt }) => ({
          ...attempt,
          answers: Object.fromEntries(
            Object.entries(answers).map(([id, answer]) => [
              id,
              {
                text: answer.text,
                files: answer.files.flatMap((file) => files.get(file) ?? []),
              },
            ])
          ),
        })),
      });
    }
  );

/** Marks the newest attempt and returns it. Parents see it at once. */
export const returnHandedIn = (
  request: Request,
  user: User,
  params: HandedInParams
) =>
  forWork(
    request,
    user,
    params,
    'update_user_groups_posts',
    async ({ contactId, db, postId, wsId }) => {
      const body = marks.safeParse(await request.json().catch(() => undefined));
      if (!body.success) return refuse('invalid_request', 400);
      // The generated database types do not list this function.
      const scoped = db.schema('private') as unknown as {
        rpc: (
          name: string,
          args: Record<string, unknown>
        ) => PromiseLike<{
          data: unknown;
          error: { code?: string } | null;
        }>;
      };
      const { data, error } = await scoped.rpc('return_homework', {
        p_ws_id: wsId,
        p_post_id: postId,
        p_contact_id: contactId,
        p_actor: user.id,
        p_submitted_at: body.data.submittedAt,
        p_review: body.data.review,
      });
      if (error?.code === '22023') return refuse('invalid_request', 400);
      if (error) throw error;
      const result = returned.parse(data);
      if (result.status === 'returned') {
        return reply({ returnedAt: result.returnedAt, told: result.told });
      }
      return result.status === 'missing'
        ? refuse('not_found', 404)
        : refuse('changed', 409);
    }
  );
