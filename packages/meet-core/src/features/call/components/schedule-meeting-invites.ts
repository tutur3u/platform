import type {
  addCalendarEventGuests,
  CalendarGuestInput,
} from '@tuturuuu/internal-api/calendar-guests';

/**
 * What happened to a scheduled meeting's guests:
 * - none: no guests were picked;
 * - sent: every guest is on the event and every invitation was queued;
 * - unsent: every guest is on the event, but `count` invitation emails were
 *   suppressed (unsubscribed) or throttled;
 * - failed: no guest was added.
 */
export type InviteOutcome =
  | { kind: 'none' }
  | { kind: 'sent' }
  | { kind: 'unsent'; count: number }
  | { kind: 'failed' };

/** Invites the picked guests to the new meeting's Calendar event. */
export async function inviteScheduledGuests(
  inviteGuests: typeof addCalendarEventGuests,
  meeting: {
    meeting: { ws_id?: string };
    calendarEvent?: { id: string };
  },
  guests: CalendarGuestInput[]
): Promise<InviteOutcome> {
  if (guests.length === 0) return { kind: 'none' };
  const eventWsId = meeting.meeting.ws_id;
  const eventId = meeting.calendarEvent?.id;
  if (!eventWsId || !eventId) return { kind: 'failed' };
  try {
    const { delivery } = await inviteGuests(eventWsId, eventId, {
      guests,
      notify: true,
      display: { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    });
    const unsent = (delivery?.suppressed ?? 0) + (delivery?.throttled ?? 0);
    return unsent > 0 ? { kind: 'unsent', count: unsent } : { kind: 'sent' };
  } catch {
    return { kind: 'failed' };
  }
}
