import { z } from 'zod';

export const GuestRsvpStatusSchema = z.enum([
  'pending',
  'accepted',
  'declined',
  'tentative',
]);
export type GuestRsvpStatus = z.infer<typeof GuestRsvpStatusSchema>;

export const InvitationKindSchema = z.enum(['invite', 'update', 'cancel']);
export type InvitationKind = z.infer<typeof InvitationKindSchema>;

/**
 * Server-built copy of an event at the moment an invitation was queued.
 * Stored in calendar_invite_deliveries.event_snapshot and rendered by the
 * dispatcher, so a cancellation still renders after the event is deleted.
 */
export const InvitationSnapshotSchema = z.object({
  v: z.literal(1),
  eventId: z.guid(),
  wsId: z.guid(),
  uid: z.string().min(1).max(255),
  sequence: z.number().int().min(0),
  title: z.string().max(1024),
  description: z.string().max(8000).nullable(),
  location: z.string().max(1000).nullable(),
  conferenceUrl: z.string().url().max(2048).nullable(),
  start: z.iso.datetime({ offset: true }),
  end: z.iso.datetime({ offset: true }),
  allDay: z.boolean(),
  timeZone: z.string().max(100).nullable(),
  organizer: z.object({
    email: z.email(),
    name: z.string().max(200).nullable(),
    userId: z.guid().nullable(),
  }),
  guestsCanSeeGuestList: z.boolean(),
  /** The source event is encrypted at rest; settled rows drop this copy. */
  encrypted: z.boolean().optional(),
  attendees: z
    .array(
      z.object({
        email: z.email(),
        name: z.string().max(200).nullable(),
        status: GuestRsvpStatusSchema,
        optional: z.boolean(),
        /**
         * A member, contact or account-linked guest in a workspace that
         * hides member emails. Other recipients see this guest by name only.
         */
        hidden: z.boolean().optional(),
      })
    )
    .max(101),
});
export type InvitationSnapshot = z.infer<typeof InvitationSnapshotSchema>;

export function deliveryIdempotencyKey(input: {
  eventId: string;
  recipientEmail: string;
  sequence: number;
  kind: InvitationKind;
}) {
  return [
    'cal-invite-v1',
    input.eventId,
    input.recipientEmail,
    input.sequence,
    input.kind,
  ].join(':');
}

export type VisibleAttendee = {
  /** Null when the guest's address is hidden from this recipient. */
  email: string | null;
  name: string | null;
  status: GuestRsvpStatus;
  optional: boolean;
};

/**
 * The attendees a given recipient may see in their copy. A hidden guest
 * keeps their address only on their own copy and as the organizer.
 */
export function attendeesVisibleTo(
  snapshot: InvitationSnapshot,
  recipientEmail: string
): VisibleAttendee[] {
  const listed = snapshot.guestsCanSeeGuestList
    ? snapshot.attendees
    : snapshot.attendees.filter(
        (attendee) =>
          attendee.email === recipientEmail ||
          attendee.email === snapshot.organizer.email
      );
  return listed.map(({ hidden, ...attendee }) =>
    hidden &&
    attendee.email !== recipientEmail &&
    attendee.email !== snapshot.organizer.email
      ? { ...attendee, email: null }
      : attendee
  );
}
