import {
  promoteEventToTask,
  scheduleWithFlexibleEvents,
} from '@tuturuuu/ai/scheduling/algorithm';
import { defaultActiveHours } from '@tuturuuu/ai/scheduling/default';
import type { Event } from '@tuturuuu/ai/scheduling/types';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { isRecordChangedCode } from '@tuturuuu/utils/record-changed-code';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import type dayjs from 'dayjs';
import { type NextRequest, NextResponse } from 'next/server';
import { resolveSessionAuthContext } from '@/lib/api-auth';
import { createCalendarOptimizer } from './tools';

const UPDATE_BATCH = 20;

/** The database refuses this write for an event with a recorded change. */
function isGuardedEventError(error: { code?: string; message?: string }) {
  return (
    isRecordChangedCode(error.code) &&
    error.message === 'Google event requires operation generation guard'
  );
}

export interface DateRange {
  start: dayjs.Dayjs;
  end: dayjs.Dayjs;
}

export interface ActiveHours {
  personal: DateRange[];
  work: DateRange[];
  meeting: DateRange[];
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ wsId: string }> }
) {
  const secretKey = process.env.INTERNAL_TRIGGER_SECRET_KEY;

  if (!secretKey) {
    return NextResponse.json(
      {
        error: 'Internal trigger secret key is not set.',
      },
      { status: 400 }
    );
  }

  const requestKey = request.headers.get('x-internal-trigger-secret-key');

  if (requestKey !== secretKey) {
    return NextResponse.json({ error: 'Invalid secret key' }, { status: 401 });
  }

  const sbAdmin = await createAdminClient();
  const requestId = Math.random().toString(36).substring(7);

  try {
    console.log(`[AUTO-SCHEDULE-${requestId}] Starting POST request`);

    let wsId: string;
    try {
      const resolvedParams = await params;
      wsId = resolvedParams.wsId;
      console.log(`[AUTO-SCHEDULE-${requestId}] Workspace ID: ${wsId}`);
    } catch (error) {
      console.error(
        `[AUTO-SCHEDULE-${requestId}] Failed to resolve params:`,
        error
      );
      return NextResponse.json(
        { error: 'Invalid workspace parameters' },
        { status: 400 }
      );
    }

    const { searchParams } = new URL(request.url);
    const streamMode = searchParams.get('stream') !== 'false';

    console.log(`[AUTO-SCHEDULE-${requestId}] Fetching tasks and events...`);

    // Fetch flexible events
    try {
      const { data: flexibleEventsData, error: flexibleEventsError } =
        await sbAdmin
          .from('workspace_calendar_events')
          .select('*')
          .eq('locked', false)
          .eq('ws_id', wsId);

      if (flexibleEventsError) {
        console.error(
          `[AUTO-SCHEDULE-${requestId}] Failed to fetch events:`,
          flexibleEventsError
        );
        throw new Error(
          `Failed to fetch events: ${flexibleEventsError.message}`
        );
      }

      const dayjs = (await import('dayjs')).default;
      const newFlexibleEvents: Event[] = (flexibleEventsData || []).map(
        (event) => ({
          id: event.id,
          // The scheduler needs a name and logs it, so it gets the id. An event
          // without a title stays out of the schedule.
          name: event.title && event.id,
          range: {
            start: dayjs(event.start_at),
            end: dayjs(event.end_at),
          },
          locked: event.locked,
          taskId: event.task_id ?? '',
        })
      );

      const runSchedulingLogic = async (
        streamUpdate?: (message: object) => void
      ) => {
        try {
          console.log(`[AUTO-SCHEDULE-${requestId}] Starting scheduling logic`);

          // 3. PREPARE DATA FOR THE SCHEDULER
          streamUpdate?.({
            status: 'running',
            message: 'Analyzing schedule...',
          });
          const lockedEvents: Event[] = [];
          const tasksToProcess = [];

          for (const event of newFlexibleEvents) {
            if (event.locked) {
              lockedEvents.push(event);
            } else {
              // If a flexible event has no task, promote it to a low-priority task to be re-scheduled.
              if (!event.taskId) {
                tasksToProcess.push(promoteEventToTask(event));
              }
            }
          }

          const activeHours = defaultActiveHours;

          // 4. RUN THE SCHEDULER TO GET THE OPTIMIZED ORDER
          streamUpdate?.({
            status: 'running',
            message: `Optimizing ${tasksToProcess.length} items...`,
          });
          const scheduleResult = scheduleWithFlexibleEvents(
            newFlexibleEvents,
            lockedEvents,
            activeHours
          );
          const { events: newScheduledEvents, logs } = scheduleResult;

          // 5. SAVE THE NEW SCHEDULE TO SUPABASE
          streamUpdate?.({
            status: 'running',
            message: 'Saving new schedule...',
          });

          // Every event is scheduled as one block under its own id.
          const stored = new Map(
            (flexibleEventsData ?? []).map((event) => [event.id, event])
          );
          const changes = newScheduledEvents.map((event) => {
            const current = stored.get(event.id);
            if (!current)
              throw new Error('Failed to save new schedule: unknown event');
            return { event, current };
          });

          // Only the times are written. Titles stay as they are stored. An
          // event that was locked or moved since it was read matches nothing.
          let skipped = 0;
          for (let i = 0; i < changes.length; i += UPDATE_BATCH) {
            const results = await Promise.all(
              changes.slice(i, i + UPDATE_BATCH).map(({ event, current }) =>
                sbAdmin
                  .from('workspace_calendar_events')
                  .update({
                    start_at: event.range.start.toISOString(),
                    end_at: event.range.end.toISOString(),
                  })
                  .eq('id', event.id)
                  .eq('ws_id', wsId)
                  .eq('locked', false)
                  .eq('start_at', current.start_at)
                  .eq('end_at', current.end_at)
                  .select('id')
              )
            );
            skipped += results.filter(({ data }) => !data?.length).length;
            const error = results.find(
              (result) => result.error && !isGuardedEventError(result.error)
            )?.error;
            if (error) {
              console.error(
                `[AUTO-SCHEDULE-${requestId}] Failed to update events:`,
                error
              );
              throw new Error(`Failed to save new schedule: ${error.message}`);
            }
          }

          console.log(
            `[AUTO-SCHEDULE-${requestId}] Scheduling complete. ${skipped} events left as they are. Logs:`,
            logs
          );
          return { message: 'Optimization complete!' };
        } catch (error) {
          console.error(
            `[AUTO-SCHEDULE-${requestId}] Error in scheduling logic:`,
            error
          );
          throw error;
        }
      };

      if (streamMode) {
        const stream = new ReadableStream({
          async start(controller) {
            const sendData = (data: object) => {
              try {
                controller.enqueue(`data: ${JSON.stringify(data)}\n\n`);
              } catch (e) {
                console.error(
                  `[AUTO-SCHEDULE-${requestId}] Error writing to stream:`,
                  e
                );
                controller.error(e);
              }
            };

            try {
              await runSchedulingLogic(sendData);
              sendData({
                status: 'complete',
                message: 'Schedule has been optimized!',
              });
            } catch (e) {
              const errorMessage =
                e instanceof Error ? e.message : 'An unknown error occurred.';
              console.error(`[AUTO-SCHEDULE-${requestId}] Stream error:`, e);
              sendData({ status: 'error', message: errorMessage });
            } finally {
              try {
                controller.close();
              } catch (closeError) {
                console.error(
                  `[AUTO-SCHEDULE-${requestId}] Error closing stream:`,
                  closeError
                );
              }
            }
          },
        });

        return new Response(stream, {
          headers: { 'Content-Type': 'text/event-stream' },
        });
      } else {
        const result = await runSchedulingLogic();
        return NextResponse.json(result);
      }
    } catch (error) {
      console.error(
        `[AUTO-SCHEDULE-${requestId}] Failed to fetch or process events:`,
        error
      );
      const errorMessage =
        error instanceof Error ? error.message : 'Failed to process events';
      return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
  } catch (error) {
    console.error(`[AUTO-SCHEDULE-${requestId}] Top-level error:`, error);
    const errorMessage =
      error instanceof Error ? error.message : 'An unexpected error occurred.';
    return NextResponse.json({ error: errorMessage }, { status: 500 });
  }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ wsId: string }> }
) {
  const requestId = Math.random().toString(36).substring(7);
  console.log(`[HEALTH-CHECK-${requestId}] Starting GET request`);

  try {
    const { wsId } = await params;
    console.log(`[HEALTH-CHECK-${requestId}] Workspace ID: ${wsId}`);

    // Authenticate via the calendar app-session before checking permissions.
    const auth = await resolveSessionAuthContext(request, {
      allowAppSessionAuth: true,
    });
    if (!auth.ok) {
      return auth.response;
    }

    // Check permissions
    console.log(
      `[HEALTH-CHECK-${requestId}] Checking permissions for workspace: ${wsId}`
    );
    const permissions = await getPermissions({ wsId, user: auth.user });
    if (!permissions) {
      return Response.json({ error: 'Not found' }, { status: 404 });
    }
    const { withoutPermission } = permissions;
    if (withoutPermission('manage_calendar')) {
      console.log(
        `[HEALTH-CHECK-${requestId}] Permission denied for manage_calendar`
      );
      return NextResponse.json(
        { error: 'You do not have permission to manage calendar' },
        { status: 403 }
      );
    }
    console.log(`[HEALTH-CHECK-${requestId}] Permissions check passed`);

    // Get date range parameters for health check
    const { searchParams } = new URL(request.url);
    const startDate = searchParams.get('startDate');
    const endDate = searchParams.get('endDate');

    const dateRange = startDate && endDate ? { startDate, endDate } : undefined;
    console.log(`[HEALTH-CHECK-${requestId}] Date range:`, dateRange);

    // Create optimizer for health analysis
    console.log(
      `[HEALTH-CHECK-${requestId}] Creating calendar optimizer for health analysis`
    );
    const optimizer = createCalendarOptimizer(wsId, dateRange);
    console.log(
      `[HEALTH-CHECK-${requestId}] Optimizer created, starting health analysis`
    );

    const startTime = Date.now();
    const healthResult = await optimizer.analyzeHealth();
    const processingTime = Date.now() - startTime;

    console.log(
      `[HEALTH-CHECK-${requestId}] Health analysis completed in ${processingTime}ms:`,
      healthResult
    );

    const response = {
      success: true,
      health: healthResult,
      algorithm: 'pure_algorithmic',
    };

    console.log(`[HEALTH-CHECK-${requestId}] Sending successful response`);
    return NextResponse.json(response);
  } catch (error) {
    console.error(`[HEALTH-CHECK-${requestId}] Calendar health check error:`, {
      error: error instanceof Error ? error.message : error,
      stack: error instanceof Error ? error.stack : undefined,
      name: error instanceof Error ? error.name : undefined,
    });

    return NextResponse.json(
      { error: 'Failed to check calendar health' },
      { status: 500 }
    );
  }
}
