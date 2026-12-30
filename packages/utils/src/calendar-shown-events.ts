import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

/** The columns that say where an event comes from. Reads select all four. */
export interface CalendarEventSource {
  external_calendar_id: string | null;
  google_calendar_id: string | null;
  provider: string | null;
  scheduling_metadata: unknown;
}

interface ReadError {
  message: string;
}

/**
 * Connections of other people are only visible to the server, so this takes an
 * admin client. It is asked for when a workspace has provider events.
 */
type LoadAdminClient = () =>
  | TypedSupabaseClient
  | PromiseLike<TypedSupabaseClient>;

const PAGE_SIZE = 200;

function isMeetingEntry(metadata: unknown) {
  return (
    !!metadata &&
    typeof metadata === 'object' &&
    'type' in metadata &&
    metadata.type === 'tuturuuu_meeting'
  );
}

/** Which provider calendar an event is in, or null for a workspace's own. */
function providerCalendar(event: CalendarEventSource): string | null {
  // A meeting made here stays the workspace's own when it is also sent out.
  if (isMeetingEntry(event.scheduling_metadata)) return null;
  const calendarId = event.external_calendar_id || event.google_calendar_id;
  if (event.provider === 'google' || event.provider === 'microsoft')
    return `${event.provider} ${calendarId}`;
  return calendarId ? `google ${calendarId}` : null;
}

async function readShownCalendars(
  loadAdminClient: LoadAdminClient,
  wsId: string
): Promise<ReadonlySet<string> | 'all'> {
  const sbAdmin = await loadAdminClient();
  const [workspace, connections] = await Promise.all([
    sbAdmin.from('workspaces').select('personal').eq('id', wsId).single(),
    sbAdmin
      .from('calendar_connections')
      .select('calendar_id, provider')
      .eq('ws_id', wsId)
      .eq('is_enabled', true),
  ]);
  if (workspace.error) throw workspace.error;
  if (workspace.data.personal) return 'all';
  if (connections.error) throw connections.error;
  return new Set(
    connections.data.map((row) => `${row.provider} ${row.calendar_id}`)
  );
}

/**
 * The one place that decides which events of a workspace leave the server. A
 * team sees its own events, and those of a Google or Microsoft calendar while
 * that calendar is connected there and switched on. A personal workspace shows
 * everything.
 *
 * The returned filter reads the connections at most once.
 */
export function createShownEventsFilter(
  loadAdminClient: LoadAdminClient,
  wsId: string
) {
  let calendars: ReturnType<typeof readShownCalendars> | undefined;

  return async <Event extends CalendarEventSource>(
    events: readonly Event[]
  ): Promise<Event[]> => {
    if (events.every((event) => providerCalendar(event) === null))
      return [...events];
    calendars ??= readShownCalendars(loadAdminClient, wsId);
    const shown = await calendars;
    if (shown === 'all') return [...events];
    return events.filter((event) => {
      const calendar = providerCalendar(event);
      return calendar === null || shown.has(calendar);
    });
  };
}

/**
 * Reads up to `limit` shown events after the first `offset` of them. `readPage`
 * gets a row range, and its order has to be the same for every page.
 */
export async function readShownEvents<Event extends CalendarEventSource>(
  loadAdminClient: LoadAdminClient,
  { limit, offset = 0, wsId }: { limit: number; offset?: number; wsId: string },
  readPage: (
    from: number,
    to: number
  ) => PromiseLike<{ data: Event[] | null; error: ReadError | null }>
): Promise<{ data: Event[]; error: null } | { data: null; error: ReadError }> {
  const filterShown = createShownEventsFilter(loadAdminClient, wsId);
  const events: Event[] = [];

  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await readPage(from, from + PAGE_SIZE - 1);
    if (error) return { data: null, error };
    const page = data ?? [];
    try {
      events.push(...(await filterShown(page)));
    } catch (filterError) {
      return { data: null, error: filterError as ReadError };
    }
    if (page.length < PAGE_SIZE || events.length >= offset + limit)
      return { data: events.slice(offset, offset + limit), error: null };
  }
}
