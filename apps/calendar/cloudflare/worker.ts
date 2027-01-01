import { handleCalendarRequest } from '#calendar-handler';
import { withWorkerRequestLog } from '../../../packages/utils/src/worker-request-log';
import type {
  CalendarExecutionContext,
  CalendarWorkerEnvironment,
} from '../src/runtime/worker-contract';

export default {
  fetch(
    request: Request,
    env: CalendarWorkerEnvironment,
    ctx: CalendarExecutionContext
  ) {
    return withWorkerRequestLog(request, () =>
      handleCalendarRequest(request, env, ctx)
    );
  },
} satisfies ExportedHandler<CloudflareEnv>;
