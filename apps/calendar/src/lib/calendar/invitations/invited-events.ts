import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { haveTuturuuuDefaultTrust } from '@tuturuuu/utils/email/tuturuuu-trust';

type AuthUser = Parameters<typeof haveTuturuuuDefaultTrust>[0];
type RsvpStatus = 'pending' | 'accepted' | 'declined' | 'tentative';

/** The most invitations one personal Calendar read considers. */
export const INVITED_EVENT_LIMIT = 200;

/**
 * The only event columns an invitee receives. Sync, provider, task and
 * scheduling details belong to the organizer's workspace.
 */
export const INVITED_EVENT_COLUMNS =
  'id, ws_id, title, description, location, start_at, end_at, color, is_encrypted';

/** The fields event decryption reads from an invited row. */
export type InvitedEventDecryptable = {
  id: string;
  ws_id: string;
  title: string;
  description: string;
  location?: string | null;
  is_encrypted?: boolean;
  [key: string]: unknown;
};

export type InvitedEventDeps = {
  sbAdmin: TypedSupabaseClient;
  /** A current Auth user by id, or null when it cannot be read. */
  getAuthUser: (userId: string) => Promise<AuthUser | null>;
  decrypt: <Row extends InvitedEventDecryptable>(
    rows: Row[],
    wsId: string
  ) => Promise<Row[]>;
};

/**
 * Whether an invitation shows on the guest's own Calendar: once they accept
 * or answer maybe, or right away when organizer and guest trust each other by
 * default. A declined invitation never shows.
 */
export function invitationVisible(rsvp: RsvpStatus, trusted: boolean) {
  return (
    rsvp === 'accepted' ||
    rsvp === 'tentative' ||
    (rsvp === 'pending' && trusted)
  );
}

/**
 * Events in other workspaces that invite the viewer, matched on the viewer's
 * confirmed Auth email. They are returned decrypted and locked: the guest
 * sees them on their own Calendar but edits stay with the organizer.
 */
export async function listInvitedEvents(
  deps: InvitedEventDeps,
  {
    viewerId,
    ownWsId,
    startAt,
    endAt,
  }: { viewerId: string; ownWsId: string; startAt: string; endAt: string }
) {
  const viewer = await deps.getAuthUser(viewerId);
  const email =
    viewer?.email_confirmed_at && typeof viewer.email === 'string'
      ? viewer.email.trim().toLowerCase()
      : null;
  if (!email) return [];

  const { data: guestRows, error: guestError } = await deps.sbAdmin
    .schema('private')
    .from('calendar_event_guests')
    .select('event_id, ws_id, rsvp_status')
    .eq('email', email)
    .eq('is_organizer', false)
    .neq('rsvp_status', 'declined')
    .neq('ws_id', ownWsId)
    .order('created_at', { ascending: false })
    .limit(INVITED_EVENT_LIMIT);
  if (guestError) throw guestError;
  if (!guestRows?.length) return [];

  const eventIds = guestRows.map((row) => row.event_id);
  const { data: settings, error: settingsError } = await deps.sbAdmin
    .schema('private')
    .from('calendar_event_invitation_settings')
    .select('event_id, organizer_user_id, cancelled_at')
    .in('event_id', eventIds);
  if (settingsError) throw settingsError;
  const organizerByEvent = new Map(
    (settings ?? [])
      .filter((row) => !row.cancelled_at && row.organizer_user_id)
      .map((row) => [row.event_id, row.organizer_user_id as string])
  );

  // Organizers are read only for pending invitations, which need trust.
  const pendingOrganizers = new Set(
    guestRows.flatMap((row) => {
      const organizerId = organizerByEvent.get(row.event_id);
      return row.rsvp_status === 'pending' &&
        organizerId &&
        organizerId !== viewerId
        ? [organizerId]
        : [];
    })
  );
  const trustByOrganizer = new Map(
    await Promise.all(
      [...pendingOrganizers].map(
        async (organizerId) =>
          [
            organizerId,
            haveTuturuuuDefaultTrust(
              viewer,
              await deps.getAuthUser(organizerId)
            ),
          ] as const
      )
    )
  );
  const visibleIds: string[] = [];
  for (const row of guestRows) {
    const organizerId = organizerByEvent.get(row.event_id);
    if (!organizerId || organizerId === viewerId) continue;
    if (
      invitationVisible(
        row.rsvp_status as RsvpStatus,
        trustByOrganizer.get(organizerId) === true
      )
    )
      visibleIds.push(row.event_id);
  }
  if (!visibleIds.length) return [];

  const { data: events, error: eventError } = await deps.sbAdmin
    .from('workspace_calendar_events')
    .select(INVITED_EVENT_COLUMNS)
    .in('id', visibleIds)
    .lt('start_at', endAt)
    .gt('end_at', startAt);
  if (eventError) throw eventError;

  const byWorkspace = new Map<string, NonNullable<typeof events>>();
  for (const event of events ?? []) {
    const group = byWorkspace.get(event.ws_id) ?? [];
    group.push(event);
    byWorkspace.set(event.ws_id, group);
  }
  const decrypted = await Promise.all(
    [...byWorkspace].map(([wsId, rows]) => deps.decrypt(rows, wsId))
  );
  return decrypted.flat().map((event) => ({
    id: event.id,
    ws_id: event.ws_id,
    title: event.title,
    description: event.description,
    location: event.location,
    start_at: event.start_at,
    end_at: event.end_at,
    color: event.color,
    locked: true as const,
  }));
}
