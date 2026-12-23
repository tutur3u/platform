import '@tanstack/react-start/server-only';
import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { loadSmartSchedulingTasks } from '@tuturuuu/tasks-ui/calendar/components/load-smart-scheduling-tasks';
import { fetchUserWorkspaceCalendarGoogleTokenForClient } from '@tuturuuu/utils/calendar-auth-token';
import { getRequestWorkspace as getWorkspace } from '@tuturuuu/utils/request-workspace';
import {
  PLAN_PANEL_COOKIE_NAME,
  parsePlanPanelOpen,
} from '@tuturuuu/ui/lib/calendar/plan-panel-state';
import {
  signedInLoaderTiming,
  type SignedInLoaderTiming,
} from '@tuturuuu/utils/signed-in-loader-timing';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { notFound, redirect } from 'next/navigation';
import { connection } from 'next/server';
import { schedulingTaskTransport } from './page-transport';
import { cookies } from './request-context';

interface PageProps {
  timing?: SignedInLoaderTiming;
  params: Promise<{
    wsId: string;
    locale: string;
  }>;
  searchParams: Promise<{
    date?: string | string[];
    eventId?: string | string[];
  }>;
}

function firstQueryValue(value?: string | string[]) {
  return Array.isArray(value) ? value[0] : value;
}

// Date-only links identify a Gregorian calendar day, independent of server timezone.
function navigationDateValue(value?: string) {
  if (!value) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === value
      ? value
      : undefined;
  }
  const instant = new Date(value);
  return Number.isFinite(instant.getTime()) ? instant.toISOString() : undefined;
}

export async function calendarPageModel({
  params,
  searchParams,
  timing = signedInLoaderTiming(),
}: PageProps) {
  await connection();

  const { wsId, locale } = await params;
  const deepLink = await searchParams;
  const eventId = firstQueryValue(deepLink.eventId);
  const requestedDate = firstQueryValue(deepLink.date);
  const user = await timing.measure('calendar-actor', () =>
    getSatelliteAppSessionUser('calendar')
  );

  if (!user?.id) redirect('/login');

  const workspace = await timing.measure('calendar-workspace', () =>
    getWorkspace(wsId, { useAdmin: true, user })
  );
  if (!workspace) notFound();

  const permissions = await timing.measure('permissions', () =>
    getPermissions({ user, wsId: workspace.id })
  );
  if (!permissions) notFound();

  const { withoutPermission } = permissions;

  if (withoutPermission('manage_calendar')) redirect(`/${wsId}/tasks`);

  const sbAdmin = await createAdminClient({ noCookie: true });

  // Start independent reads after permission verification. Capture failures now
  // so a linked-event lookup error remains authoritative without an unhandled
  // rejection from the background reads.
  const calendarDataPromise = Promise.all([
    timing.measure('google-token', () =>
      fetchUserWorkspaceCalendarGoogleTokenForClient(sbAdmin, {
        wsId: workspace.id,
        userId: user.id,
      })
    ),
    timing.measure('scheduling-tasks', () =>
      loadSmartSchedulingTasks({
        resolvedWsId: workspace.id,
        userId: user.id,
      })
    ),
  ]).then(
    (data) => ({ data }),
    (error: unknown) => ({ error })
  );

  let initialDate = navigationDateValue(requestedDate);
  if (!initialDate && eventId) {
    const { data: linkedEvent, error: linkedEventError } = await timing.measure(
      'linked-event',
      async () =>
        sbAdmin
          .from('workspace_calendar_events')
          .select('start_at')
          .eq('id', eventId)
          .eq('ws_id', workspace.id)
          .maybeSingle()
    );
    if (linkedEventError) throw linkedEventError;
    // Stored event start_at is an instant, even when navigation has a date-only contract.
    const eventStart = linkedEvent?.start_at
      ? new Date(linkedEvent.start_at)
      : null;
    initialDate =
      eventStart && Number.isFinite(eventStart.getTime())
        ? eventStart.toISOString()
        : undefined;
  }
  const calendarData = await calendarDataPromise;
  if ('error' in calendarData) throw calendarData.error;
  const [googleToken, smartSchedulingTasks] = calendarData.data;

  const enableSmartScheduling = true;
  const isPersonalWorkspace = !!workspace.personal;

  const defaultPlanPanelOpen = parsePlanPanelOpen(
    (await cookies()).get(PLAN_PANEL_COOKIE_NAME)?.value
  );

  return {
    defaultPlanPanelOpen,
    enableSmartScheduling,
    experimentalGoogleToken: googleToken,
    initialDate,
    initialEventId: eventId,
    isPersonalWorkspace,
    locale,
    smartSchedulingTasks:
      smartSchedulingTasks?.map(schedulingTaskTransport) ?? null,
    userId: user.id,
    workspace,
  };
}
