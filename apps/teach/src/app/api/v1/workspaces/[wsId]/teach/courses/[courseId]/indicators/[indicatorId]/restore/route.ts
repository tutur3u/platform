import { markingReady } from '@/lib/marking-ready';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withSessionAuth } from '@/lib/api-auth';
import {
  resolveTeachCourse,
  serverError,
  TEACH_WRITE,
} from '@/lib/teach-course-request';

const ParamsSchema = z.object({
  courseId: z.guid(),
  indicatorId: z.guid(),
  wsId: z.string().min(1),
});

export const POST = withSessionAuth(async (_request, context, params) => {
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
    .rpc('restore_user_group_metric', {
      p_group_id: scope.params.courseId,
      p_metric_id: scope.params.indicatorId,
      p_ws_id: scope.access.normalizedWsId,
    });
  if (error) return serverError('Error restoring indicator', error);
  return data
    ? NextResponse.json({ message: 'success' })
    : NextResponse.json(
        { message: 'Indicator can no longer be restored' },
        { status: 404 }
      );
}, TEACH_WRITE);
