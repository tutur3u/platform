import { markingReady } from '@/lib/marking-ready';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withSessionAuth } from '@/lib/api-auth';
import {
  readBody,
  resolveTeachCourse,
  serverError,
  TEACH_WRITE,
} from '@/lib/teach-course-request';

const ParamsSchema = z.object({
  courseId: z.guid(),
  indicatorId: z.guid(),
  wsId: z.string().min(1),
});
const RenameSchema = z.strictObject({
  name: z.string().trim().min(1).max(128),
  unit: z.string().trim().max(64),
});

const notFound = () =>
  NextResponse.json({ message: 'Indicator not found' }, { status: 404 });

export const PATCH = withSessionAuth(async (request, context, params) => {
  const body = await readBody(request, RenameSchema);
  if (body instanceof NextResponse) return body;
  const scope = await resolveTeachCourse({
    context,
    params,
    permission: 'update_user_groups_scores',
    schema: ParamsSchema,
  });
  if (scope instanceof NextResponse) return scope;
  if (!(await markingReady(scope.access.sbAdmin))) {
    return NextResponse.json(
      { message: 'Marking unavailable' },
      { status: 404 }
    );
  }

  const { data, error } = await scope.access.sbAdmin
    .from('user_group_metrics')
    .update(body.data)
    .eq('id', scope.params.indicatorId)
    .eq('group_id', scope.params.courseId)
    .eq('ws_id', scope.access.normalizedWsId)
    .select('id')
    .maybeSingle();
  if (error) return serverError('Error updating indicator', error);
  return data ? NextResponse.json({ message: 'success' }) : notFound();
}, TEACH_WRITE);

export const DELETE = withSessionAuth(async (_request, context, params) => {
  const scope = await resolveTeachCourse({
    context,
    params,
    permission: 'delete_user_groups_scores',
    schema: ParamsSchema,
  });
  if (scope instanceof NextResponse) return scope;
  if (!(await markingReady(scope.access.sbAdmin))) {
    return NextResponse.json(
      { message: 'Marking unavailable' },
      { status: 404 }
    );
  }

  const { data, error } = await scope.access.sbAdmin
    .schema('private')
    .rpc('remove_user_group_metric', {
      p_actor: scope.access.userId,
      p_group_id: scope.params.courseId,
      p_metric_id: scope.params.indicatorId,
      p_ws_id: scope.access.normalizedWsId,
    });
  // A health record still points to the column.
  if (error?.code === '23503') {
    return NextResponse.json(
      { message: 'Indicator is used by other records' },
      { status: 409 }
    );
  }
  if (error) return serverError('Error deleting indicator', error);
  return data ? NextResponse.json({ message: 'success' }) : notFound();
}, TEACH_WRITE);
