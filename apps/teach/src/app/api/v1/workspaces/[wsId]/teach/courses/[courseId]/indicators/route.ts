import { markingReady } from '@/lib/marking-ready';
import {
  getTeachActorWorkspaceUserId,
  requireTeachWorkspaceAccess,
  validateTeachCourse,
} from '@tuturuuu/education-core/teach/api';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withSessionAuth } from '@/lib/api-auth';
import { TEACH_MARKING } from '@/lib/teach-course-request';

const RouteParamsSchema = z.object({
  courseId: z.guid(),
  wsId: z.string().min(1),
});

const CreateIndicatorSchema = z.object({
  factor: z.number().positive().optional(),
  is_weighted: z.boolean().optional(),
  name: z.string().trim().min(1).max(128),
  unit: z.string().trim().max(64).optional(),
});

const UpdateIndicatorValuesSchema = z
  .array(
    z
      .object({
        feedback: z
          .string()
          .trim()
          .max(2000)
          .transform((text) => text || null)
          .nullable()
          .optional(),
        indicator_id: z.guid(),
        user_id: z.guid(),
        value: z.number().nullable().optional(),
      })
      .refine(
        (entry) => entry.value !== undefined || entry.feedback !== undefined
      )
  )
  .max(500)
  .refine(
    (entries) =>
      new Set(entries.map((entry) => `${entry.user_id}:${entry.indicator_id}`))
        .size === entries.length
  );

const PAGE_SIZE = 1000;
const REMOVED_DAYS = 30;

type UpdateIndicatorValue = z.infer<typeof UpdateIndicatorValuesSchema>[number];
type IndicatorValueTargetValidationIssue = 'invalid-indicator' | 'invalid-user';

async function validateIndicatorValueTargets({
  courseId,
  db,
  values,
  wsId,
}: {
  courseId: string;
  db: TypedSupabaseClient;
  values: UpdateIndicatorValue[];
  wsId: string;
}): Promise<IndicatorValueTargetValidationIssue | null> {
  if (!values.length) return null;

  const indicatorIds = [...new Set(values.map((value) => value.indicator_id))];
  const userIds = [...new Set(values.map((value) => value.user_id))];

  const [indicatorsResult, membersResult] = await Promise.all([
    db
      .from('user_group_metrics')
      .select('id')
      .eq('ws_id', wsId)
      .eq('group_id', courseId)
      .in('id', indicatorIds),
    db
      .from('workspace_user_groups_users')
      .select(
        'user_id, workspace_users!workspace_user_roles_users_user_id_fkey!inner(id)'
      )
      .eq('group_id', courseId)
      .in('user_id', userIds)
      .eq('workspace_users.ws_id', wsId)
      .eq('workspace_users.archived', false),
  ]);

  if (indicatorsResult.error) throw indicatorsResult.error;
  if (membersResult.error) throw membersResult.error;

  const validIndicatorIds = new Set(
    (indicatorsResult.data ?? []).map((indicator) => indicator.id)
  );
  if (indicatorIds.some((indicatorId) => !validIndicatorIds.has(indicatorId))) {
    return 'invalid-indicator';
  }

  const validUserIds = new Set(
    (membersResult.data ?? []).map((member) => member.user_id)
  );
  if (userIds.some((userId) => !validUserIds.has(userId))) {
    return 'invalid-user';
  }

  return null;
}

/** Every mark of a class; the API answers at most `PAGE_SIZE` rows at once. */
async function listMarks(db: TypedSupabaseClient, courseId: string, ready: boolean) {
  const marks: {
    feedback: string | null;
    indicator_id: string;
    user_id: string;
    value: number | null;
  }[] = [];
  for (;;) {
    const { data, error } = await db
      .from('user_indicators')
      .select(
        ready ? 'user_id, indicator_id, value, feedback, user_group_metrics!inner(group_id)'
          : 'user_id, indicator_id, value, user_group_metrics!inner(group_id)'
      )
      .eq('user_group_metrics.group_id', courseId)
      .order('user_id')
      .order('indicator_id')
      .range(marks.length, marks.length + PAGE_SIZE - 1);
    if (error) return { data: null, error };
    marks.push(
      ...data.map((row) => ({
        feedback: 'feedback' in row && typeof row.feedback === 'string' ? row.feedback : null,
        indicator_id: row.indicator_id,
        user_id: row.user_id,
        value: row.value,
      }))
    );
    if (data.length < PAGE_SIZE) return { data: marks, error: null };
  }
}

export const GET = withSessionAuth(
  async (
    _request,
    context,
    params:
      | { wsId: string; courseId: string }
      | Promise<{ wsId: string; courseId: string }>
  ) => {
    const parsedParams = RouteParamsSchema.safeParse(await params);
    if (!parsedParams.success) {
      return NextResponse.json(
        { message: 'Invalid route params', errors: parsedParams.error.issues },
        { status: 400 }
      );
    }

    const access = await requireTeachWorkspaceAccess({
      context,
      permission: 'view_user_groups_scores',
      wsId: parsedParams.data.wsId,
    });
    if (access instanceof NextResponse) return access;

    const course = await validateTeachCourse({
      courseId: parsedParams.data.courseId,
      db: access.sbAdmin,
      wsId: access.normalizedWsId,
    });
    if (!course) {
      return NextResponse.json(
        { message: 'Course not found' },
        { status: 404 }
      );
    }

    const ready = await markingReady(access.sbAdmin);
    const canDelete = ready && access.can('delete_user_groups_scores');
    const [metricsResult, valuesResult, removedResult] = await Promise.all([
      access.sbAdmin
        .from('user_group_metrics')
        .select('id, name, factor, unit, is_weighted, created_at')
        .eq('group_id', parsedParams.data.courseId)
        .order('created_at', { ascending: true }),
      listMarks(access.sbAdmin, parsedParams.data.courseId, ready),
      canDelete
        ? access.sbAdmin
            .schema('private')
            .from('removed_user_group_metrics')
            .select('id, name, removed_at')
            .eq('group_id', parsedParams.data.courseId)
            .gte(
              'removed_at',
              new Date(Date.now() - REMOVED_DAYS * 86_400_000).toISOString()
            )
            .order('removed_at', { ascending: false })
            .limit(50)
        : { data: [], error: null },
    ]);

    if (metricsResult.error) {
      console.error('Failed to fetch Teach indicators', {
        error: metricsResult.error,
      });
      return NextResponse.json(
        { message: 'Error fetching indicators' },
        { status: 500 }
      );
    }

    if (valuesResult.error) {
      console.error('Failed to fetch Teach indicator values', {
        error: valuesResult.error,
      });
      return NextResponse.json(
        { message: 'Error fetching indicator values' },
        { status: 500 }
      );
    }

    if (removedResult.error) {
      console.error('Failed to fetch removed Teach indicators', {
        error: removedResult.error,
      });
      return NextResponse.json(
        { message: 'Error fetching removed indicators' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      indicators: metricsResult.data ?? [],
      permissions: {
        create: access.can('create_user_groups_scores'),
        delete: canDelete,
        update: ready && access.can('update_user_groups_scores'),
      },
      removed: removedResult.data,
      values: valuesResult.data,
    });
  },
  {
    allowAppSessionAuth: { targetApp: 'teach' },
    rateLimit: { maxRequests: 120, windowMs: 60000 },
  }
);

export const POST = withSessionAuth(
  async (
    request,
    context,
    params:
      | { wsId: string; courseId: string }
      | Promise<{ wsId: string; courseId: string }>
  ) => {
    const parsedParams = RouteParamsSchema.safeParse(await params);
    if (!parsedParams.success) {
      return NextResponse.json(
        { message: 'Invalid route params', errors: parsedParams.error.issues },
        { status: 400 }
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { message: 'Invalid request body' },
        { status: 400 }
      );
    }

    const parsedBody = CreateIndicatorSchema.safeParse(body);
    if (!parsedBody.success) {
      return NextResponse.json(
        { message: 'Invalid request body', errors: parsedBody.error.issues },
        { status: 400 }
      );
    }

    const access = await requireTeachWorkspaceAccess({
      context,
      permission: 'create_user_groups_scores',
      wsId: parsedParams.data.wsId,
    });
    if (access instanceof NextResponse) return access;

    const course = await validateTeachCourse({
      courseId: parsedParams.data.courseId,
      db: access.sbAdmin,
      wsId: access.normalizedWsId,
    });
    if (!course) {
      return NextResponse.json(
        { message: 'Course not found' },
        { status: 404 }
      );
    }

    const { data, error } = await access.sbAdmin
      .from('user_group_metrics')
      .insert({
        factor: parsedBody.data.factor ?? 1,
        group_id: parsedParams.data.courseId,
        is_weighted: parsedBody.data.is_weighted ?? true,
        name: parsedBody.data.name,
        unit: parsedBody.data.unit ?? '',
        ws_id: access.normalizedWsId,
      })
      .select('id, name, factor, unit, is_weighted, created_at')
      .single();

    if (error) {
      console.error('Failed to create Teach indicator', { error });
      return NextResponse.json(
        { message: 'Error creating indicator' },
        { status: 500 }
      );
    }

    return NextResponse.json(data);
  },
  {
    allowAppSessionAuth: { targetApp: 'teach' },
    rateLimit: { maxRequests: 60, windowMs: 60000 },
  }
);

export const PATCH = withSessionAuth(
  async (
    request,
    context,
    params:
      | { wsId: string; courseId: string }
      | Promise<{ wsId: string; courseId: string }>
  ) => {
    const parsedParams = RouteParamsSchema.safeParse(await params);
    if (!parsedParams.success) {
      return NextResponse.json(
        { message: 'Invalid route params', errors: parsedParams.error.issues },
        { status: 400 }
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { message: 'Invalid request body' },
        { status: 400 }
      );
    }

    const parsedBody = UpdateIndicatorValuesSchema.safeParse(body);
    if (!parsedBody.success) {
      return NextResponse.json(
        { message: 'Invalid request body', errors: parsedBody.error.issues },
        { status: 400 }
      );
    }

    const access = await requireTeachWorkspaceAccess({
      context,
      permission: 'update_user_groups_scores',
      wsId: parsedParams.data.wsId,
    });
    if (access instanceof NextResponse) return access;

    const course = await validateTeachCourse({
      courseId: parsedParams.data.courseId,
      db: access.sbAdmin,
      wsId: access.normalizedWsId,
    });
    if (!course) {
      return NextResponse.json(
        { message: 'Course not found' },
        { status: 404 }
      );
    }

    let targetValidationIssue: IndicatorValueTargetValidationIssue | null;
    try {
      targetValidationIssue = await validateIndicatorValueTargets({
        courseId: parsedParams.data.courseId,
        db: access.sbAdmin,
        values: parsedBody.data,
        wsId: access.normalizedWsId,
      });
    } catch (error) {
      console.error('Failed to validate Teach indicator value targets', {
        error,
      });
      return NextResponse.json(
        { message: 'Error validating indicator values' },
        { status: 500 }
      );
    }

    if (targetValidationIssue === 'invalid-indicator') {
      return NextResponse.json(
        { message: 'Indicator values must belong to this course' },
        { status: 400 }
      );
    }

    if (targetValidationIssue === 'invalid-user') {
      return NextResponse.json(
        { message: 'Indicator users must be enrolled in this course' },
        { status: 400 }
      );
    }

    if (parsedBody.data.length === 0) {
      return NextResponse.json({ message: 'success' });
    }

    const actorId = await getTeachActorWorkspaceUserId({
      db: access.sbAdmin,
      platformUserId: context.user.id,
      wsId: access.normalizedWsId,
    });

    // One write needs the same columns in every row, so rows that leave a field
    // out are written apart and keep what is saved there.
    const batches = new Map<string, UpdateIndicatorValue[]>();
    if (parsedBody.data.some((row) => row.feedback !== undefined) && !(await markingReady(access.sbAdmin))) {
      return NextResponse.json({ message: 'Feedback unavailable' }, { status: 404 });
    }
    for (const { feedback, indicator_id, user_id, value } of parsedBody.data) {
      const row = {
        indicator_id,
        user_id,
        ...(feedback === undefined ? {} : { feedback }),
        ...(value === undefined ? {} : { value }),
      };
      const columns = Object.keys(row).join();
      batches.set(columns, [...(batches.get(columns) ?? []), row]);
    }
    const saved = await Promise.all(
      [...batches.values()].map((rows) =>
        access.sbAdmin
          .from('user_indicators')
          .upsert(rows.map((row) => ({ ...row, creator_id: actorId })))
      )
    );
    const error = saved.find((result) => result.error)?.error;

    if (error) {
      console.error('Failed to save Teach indicator values', { error });
      return NextResponse.json(
        { message: 'Error saving indicator values' },
        { status: 500 }
      );
    }

    return NextResponse.json({ message: 'success' });
  },
  TEACH_MARKING
);
