/**
 * Unified Schedule API
 *
 * POST - Trigger unified scheduling for habits and tasks
 * GET  - Get scheduling status and metadata for the workspace
 *
 * This endpoint uses the preview-engine for scheduling logic:
 * 1. Schedules habits FIRST (by priority, respecting ideal_time)
 * 2. Schedules tasks SECOND (by deadline + priority, back-to-back)
 * 3. Skips habit instances that deviate too far from preferred time
 *
 * All scheduling uses the same algorithm as the preview panel.
 */

import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import type { CalendarEvent } from '@tuturuuu/types/primitives/calendar-event';
import type { Habit } from '@tuturuuu/types/primitives/Habit';
import { sanitizeLogValue } from '@tuturuuu/utils/log-sanitizer';
import { type NextRequest, NextResponse } from 'next/server';
import { validate } from 'uuid';
import { resolveSessionAuthContext } from '@/lib/api-auth';
import { listActiveHabitSkipDates } from '@/lib/calendar/habit-skips';
import { fetchSchedulableTasksForWorkspace } from '@/lib/calendar/schedulable-tasks';
import {
  createEventsFromPreview,
  getPrivateSchedulingClient,
} from '@/lib/calendar/schedule-apply';
import { shouldBlockSafeApply } from '@/lib/calendar/schedule-apply-policy';
import { filterLinkablePreviewEvents } from '@/lib/calendar/schedule-source-access';
import { fetchHourSettings } from '@/lib/calendar/task-scheduler';
import { refuseCalendarTaskWorkspace } from '@/lib/calendar/task-workspace-access';
import {
  generatePreview,
  type HourSettings,
  type PreviewEvent,
} from '@/lib/calendar/unified-scheduler/preview-engine';

interface RouteParams {
  wsId: string;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<RouteParams> }
) {
  try {
    const { wsId } = await params;

    if (!validate(wsId)) {
      return NextResponse.json(
        { error: 'Invalid workspace ID' },
        { status: 400 }
      );
    }

    let supabase = await createClient();
    const sbAdmin = await createAdminClient();

    // Check for cron secret authorization (for background jobs)
    const cronSecret =
      process.env.CRON_SECRET ?? process.env.VERCEL_CRON_SECRET ?? '';
    const authHeader = request.headers.get('Authorization');
    const isCronAuth = cronSecret && authHeader === `Bearer ${cronSecret}`;

    // Workspace mode detection (personal vs workspace)
    const { data: workspaceInfo, error: workspaceError } = await sbAdmin
      .from('workspaces')
      .select('personal')
      .eq('id', wsId)
      .maybeSingle();
    const isPersonalWorkspace = !!workspaceInfo?.personal;

    // If not cron auth, require user authentication
    let currentUserId: string | null = null;
    if (!isCronAuth) {
      // App-session admission (tasks-ui, the CLI) hands the handler a
      // service-role client, so every check below is keyed on user.id and
      // every read and write carries its own workspace fence.
      const auth = await resolveSessionAuthContext(request, {
        allowAppSessionAuth: true,
      });
      if (!auth.ok) return auth.response;
      const { user } = auth;
      supabase = auth.supabase;
      currentUserId = user.id;

      // Verify workspace access
      const refusal = await refuseCalendarTaskWorkspace({
        sbAdmin,
        supabase,
        userId: user.id,
        wsId,
        messages: {
          lookupFailed: 'Failed to verify workspace membership',
          denied: "You don't have access to this workspace",
        },
      });
      if (refusal) return refusal;

      const { data: canManageCalendar, error: permissionError } =
        await supabase.rpc('has_workspace_permission', {
          p_ws_id: wsId,
          p_user_id: user.id,
          p_permission: 'manage_calendar',
        });
      if (permissionError) {
        console.error(
          '[Schedule] Failed to verify calendar permission:',
          sanitizeLogValue(permissionError)
        );
        return NextResponse.json(
          { error: 'Failed to verify calendar permission' },
          { status: 500 }
        );
      }
      if (!canManageCalendar) {
        return NextResponse.json(
          { error: 'You do not have permission to manage calendar' },
          { status: 403 }
        );
      }
    } else if (workspaceError || !workspaceInfo) {
      // Without the workspace row its mode is unknown, so the job stops here.
      console.error(
        '[Schedule] Failed to read the workspace:',
        sanitizeLogValue(workspaceError ?? 'not found')
      );
      return NextResponse.json(
        { error: 'Failed to read the workspace' },
        { status: 500 }
      );
    } else if (isPersonalWorkspace) {
      // Personal scheduling is user-scoped and must not run via cron.
      return NextResponse.json(
        { error: 'Personal workspace scheduling requires a signed-in user' },
        { status: 401 }
      );
    }

    // Parse optional body for options
    let windowDays = 30;
    let previewEvents: PreviewEvent[] | undefined;
    let clientTimezone: string | undefined;
    let applyMode: 'safe-apply' | 'full-apply' = 'full-apply';
    let applyScope: 'impacted-only' | 'full-window' = 'impacted-only';
    let previewWarnings: string[] = [];
    let previewSummary:
      | {
          totalEvents: number;
          habitsScheduled: number;
          tasksScheduled: number;
          partiallyScheduledTasks: number;
          unscheduledTasks: number;
        }
      | undefined;
    try {
      const body = await request.json();
      if (body.windowDays && typeof body.windowDays === 'number') {
        windowDays = Math.min(Math.max(body.windowDays, 7), 90); // Limit 7-90 days
      }
      if (typeof body.clientTimezone === 'string') {
        clientTimezone = body.clientTimezone;
      }
      if (Array.isArray(body.previewEvents)) {
        previewEvents = body.previewEvents as PreviewEvent[];
        console.log(
          `[Schedule] Received ${previewEvents.length} preview events from client`
        );
      } else {
        console.log(
          `[Schedule] No preview events in body, will generate fresh`
        );
      }
      if (body.mode === 'safe-apply' || body.mode === 'full-apply') {
        applyMode = body.mode;
      }
      if (body.scope === 'impacted-only' || body.scope === 'full-window') {
        applyScope = body.scope;
      }
      if (Array.isArray(body.warnings)) {
        previewWarnings = body.warnings.filter(
          (warning: unknown): warning is string => typeof warning === 'string'
        );
      }
      if (body.summary) {
        previewSummary = body.summary;
      }
    } catch (parseError) {
      console.log('[Schedule] Body parse error:', sanitizeLogValue(parseError));
      // No body or invalid JSON, use defaults
    }

    // What this run plans: the workspace's habits, and the tasks the caller
    // schedules for themselves. A run without a user plans no tasks. Only the
    // events of these habits and tasks may be moved or deleted.
    const [habitsResult, tasks] = await Promise.all([
      // Active habits with auto_schedule enabled AND visible in calendar
      sbAdmin
        .from('workspace_habits')
        .select('*')
        .eq('ws_id', wsId)
        .eq('is_active', true)
        .eq('auto_schedule', true)
        .eq('is_visible_in_calendar', true)
        .is('deleted_at', null),
      currentUserId
        ? fetchSchedulableTasksForWorkspace({
            sbAdmin,
            wsId,
            userId: currentUserId,
            isPersonalWorkspace,
          })
        : [],
    ]);
    if (habitsResult.error) throw habitsResult.error;
    const habits = (habitsResult.data as Habit[]) || [];

    // If preview events were not provided, generate them using preview-engine
    // This ensures the same algorithm is used for both preview and apply
    if (!previewEvents || previewEvents.length === 0) {
      // Fetch all required data for scheduling
      const now = new Date();
      const endDate = new Date(now);
      endDate.setDate(endDate.getDate() + windowDays);
      const startOfToday = new Date(now);
      startOfToday.setHours(0, 0, 0, 0);

      const [
        hourSettingsResult,
        eventsResult,
        timezoneResult,
        habitEventsResult,
      ] = await Promise.all([
        fetchHourSettings(supabase as any, wsId),

        // All existing calendar events in the window (including locked ones)
        sbAdmin
          .from('workspace_calendar_events')
          .select('id, title, start_at, end_at, color, locked')
          .eq('ws_id', wsId)
          .gt('end_at', now.toISOString())
          .lt('start_at', endDate.toISOString()),

        // Workspace timezone
        sbAdmin.from('workspaces').select('timezone').eq('id', wsId).single(),

        sbAdmin
          .from('habit_calendar_events')
          .select(
            `
              habit_id,
              occurrence_date,
              workspace_calendar_events!inner(id, start_at, end_at, locked, ws_id)
            `
          )
          .eq('workspace_calendar_events.ws_id', wsId)
          .gte('workspace_calendar_events.start_at', startOfToday.toISOString())
          .lte('workspace_calendar_events.start_at', endDate.toISOString()),
      ]);

      const habitSkips = await listActiveHabitSkipDates(
        sbAdmin as any,
        wsId,
        habits.map((habit) => habit.id),
        now.toISOString().split('T')[0] ?? '',
        endDate.toISOString().split('T')[0] ?? ''
      );
      const existingEvents = (eventsResult.data || []).map((e) => ({
        id: e.id,
        title: e.title,
        start_at: e.start_at,
        end_at: e.end_at,
        color: e.color,
        locked: e.locked,
      })) as CalendarEvent[];

      const isValidTz = (tz: string) => {
        try {
          // eslint-disable-next-line no-new
          new Intl.DateTimeFormat('en-US', { timeZone: tz });
          return true;
        } catch {
          return false;
        }
      };

      // Resolve timezone:
      // - If workspace has a fixed IANA timezone, use it.
      // - If workspace timezone is auto/unset:
      //   - Cron/background: reject (requires fixed timezone)
      //   - User-initiated: require clientTimezone (browser)
      const configuredTimezone = timezoneResult.data?.timezone || 'auto';
      const needsClientTimezone =
        !configuredTimezone || configuredTimezone === 'auto';
      const resolvedTimezone = !needsClientTimezone
        ? configuredTimezone
        : (() => {
            if (isCronAuth) {
              throw new Error(
                'Workspace timezone is set to auto. Please set a fixed workspace timezone to enable background scheduling.'
              );
            }
            if (!clientTimezone || !isValidTz(clientTimezone)) {
              throw new Error(
                'Workspace timezone is not set. Please set a fixed workspace timezone before using Smart Schedule.'
              );
            }
            return clientTimezone;
          })();

      const skippedHabitDays = new Set(
        habitSkips.map((skip) => `${skip.habit_id}:${skip.occurrence_date}`)
      );
      const existingHabitInstanceCounts = new Map<string, number>();
      const existingHabitScheduledMinutes = new Map<string, number>();
      const existingHabitDependencyAnchors = new Map<
        string,
        Array<{ start_at: string; end_at: string }>
      >();
      if (habitEventsResult?.data) {
        for (const event of habitEventsResult.data as any[]) {
          const habitId = event.habit_id;
          const occurrenceDate = event.occurrence_date;
          const eventStartAt = event.workspace_calendar_events?.start_at;
          const eventEndAt = event.workspace_calendar_events?.end_at;
          const isLocked = event.workspace_calendar_events?.locked === true;
          if (!habitId || !occurrenceDate) continue;
          if (!isLocked) continue;
          const habitDayKey = `${habitId}:${occurrenceDate}`;
          existingHabitInstanceCounts.set(
            habitDayKey,
            (existingHabitInstanceCounts.get(habitDayKey) ?? 0) + 1
          );
          if (eventStartAt && eventEndAt) {
            const dependencyAnchors =
              existingHabitDependencyAnchors.get(habitDayKey) ?? [];
            dependencyAnchors.push({
              start_at: eventStartAt,
              end_at: eventEndAt,
            });
            existingHabitDependencyAnchors.set(habitDayKey, dependencyAnchors);
          }
          if (eventStartAt && eventEndAt) {
            const durationMinutes = Math.max(
              0,
              Math.round(
                (new Date(eventEndAt).getTime() -
                  new Date(eventStartAt).getTime()) /
                  60000
              )
            );
            existingHabitScheduledMinutes.set(
              habitDayKey,
              (existingHabitScheduledMinutes.get(habitDayKey) ?? 0) +
                durationMinutes
            );
          }
        }
      }

      // Generate preview using the centralized algorithm
      const preview = generatePreview(
        habits,
        tasks,
        existingEvents,
        hourSettingsResult as HourSettings,
        {
          windowDays,
          timezone: resolvedTimezone,
          existingHabitDays: skippedHabitDays,
          existingHabitInstanceCounts,
          existingHabitScheduledMinutes,
          existingHabitDependencyAnchors,
        }
      );

      previewEvents = preview.events;
      previewWarnings = preview.warnings;
      previewSummary = preview.summary;
    }

    if (applyMode === 'safe-apply' && previewSummary) {
      const blockReason = shouldBlockSafeApply({
        warnings: previewWarnings,
        summary: previewSummary,
      });

      if (blockReason) {
        return NextResponse.json(
          {
            error:
              'Safe apply blocked because the schedule still has unresolved warnings.',
            code: 'safe_apply_blocked',
            details: blockReason,
          },
          { status: 409 }
        );
      }
    }

    // Client-supplied preview events name their task or habit by id, and the
    // links are written with the service role. Events whose source the caller
    // may not link are dropped; unknown ids are dropped the same way.
    const linkable = await filterLinkablePreviewEvents(
      { sbAdmin, userId: currentUserId, wsId },
      previewEvents
    );
    if (linkable.dropped > 0) {
      console.warn(
        `[Schedule] Dropped ${linkable.dropped} of ${previewEvents.length} preview events with an unlinkable source`
      );
    }
    previewEvents = currentUserId
      ? linkable.kept
      : linkable.kept.filter((event) => event.type !== 'task');

    // Log for debugging
    console.log(
      `[Schedule] Processing ${previewEvents.length} preview events for ws ${sanitizeLogValue(wsId)} (${sanitizeLogValue(applyMode)}, ${sanitizeLogValue(applyScope)})`
    );

    // Now persist the preview events (whether provided or generated)
    const response = await createEventsFromPreview(
      sbAdmin as any,
      wsId,
      previewEvents,
      windowDays,
      {
        habitIds: new Set(habits.map((habit) => habit.id)),
        taskIds: new Set(tasks.map((task) => task.id)),
      }
    );

    const payload = await response.json();
    return NextResponse.json({
      ...payload,
      applyMode,
      applyScope,
    });
  } catch (error) {
    console.error('Error in unified schedule POST:', sanitizeLogValue(error));
    if (
      error instanceof Error &&
      (error.message.startsWith('Workspace timezone is not set') ||
        error.message.startsWith('Workspace timezone is set to auto'))
    ) {
      return NextResponse.json({ error: error.message }, { status: 422 });
    }
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<RouteParams> }
) {
  try {
    const { wsId } = await params;

    if (!validate(wsId)) {
      return NextResponse.json(
        { error: 'Invalid workspace ID' },
        { status: 400 }
      );
    }

    const sbAdmin = await createAdminClient();
    const privateAdmin = getPrivateSchedulingClient(sbAdmin);

    // Under app-session admission auth.supabase is a service-role client:
    // access is decided by the user.id checks below, not by RLS.
    const auth = await resolveSessionAuthContext(request, {
      allowAppSessionAuth: true,
    });
    if (!auth.ok) return auth.response;
    const { user } = auth;
    const supabase = auth.supabase;
    const refusal = await refuseCalendarTaskWorkspace({
      sbAdmin,
      supabase,
      userId: user.id,
      wsId,
      messages: {
        lookupFailed: 'Failed to verify workspace access',
        denied: "You don't have access to this workspace",
      },
    });
    if (refusal) return refusal;

    const { data: wsInfo } = await sbAdmin
      .from('workspaces')
      .select('personal')
      .eq('id', wsId)
      .maybeSingle();
    const isPersonalWorkspace = !!wsInfo?.personal;

    // Fetch scheduling metadata
    const { data: metadata } = await privateAdmin
      .from('workspace_scheduling_metadata')
      .select('*')
      .eq('ws_id', wsId)
      .single();

    // Fetch counts of schedulable items
    const [habitsResult, schedulableTasks] = await Promise.all([
      sbAdmin
        .from('workspace_habits')
        .select('id', { count: 'exact' })
        .eq('ws_id', wsId)
        .eq('is_active', true)
        .eq('auto_schedule', true)
        .is('deleted_at', null),
      fetchSchedulableTasksForWorkspace({
        sbAdmin,
        wsId,
        userId: user.id,
        isPersonalWorkspace,
      }),
    ]);

    return NextResponse.json({
      lastScheduledAt: metadata?.last_scheduled_at ?? null,
      lastStatus: metadata?.last_status ?? null,
      lastMessage: metadata?.last_message ?? null,
      statistics: {
        habitsScheduled: metadata?.habits_scheduled ?? 0,
        tasksScheduled: metadata?.tasks_scheduled ?? 0,
        eventsCreated: metadata?.events_created ?? 0,
        bumpedHabits: metadata?.bumped_habits ?? 0,
        windowDays: metadata?.window_days ?? 30,
      },
      schedulableItems: {
        activeHabits: habitsResult.count ?? 0,
        autoScheduleTasks: schedulableTasks.length,
      },
      mode: isPersonalWorkspace ? 'personal' : 'workspace',
    });
  } catch (error) {
    console.error('Error in unified schedule GET:', sanitizeLogValue(error));
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
