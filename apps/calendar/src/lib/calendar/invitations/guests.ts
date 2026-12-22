import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { z } from 'zod';
import {
  assertNativeInvitationEvent,
  buildInvitationSnapshot,
  type CalendarEventRow,
  ensureInvitationSettings,
  type GuestRow,
  InvitationError,
  listEventGuests,
  loadInvitationEvent,
  loadOrganizerIdentity,
} from './context';
import {
  type InvitationDeliveryDeps,
  type QueueSummary,
  dispatchInvitationDeliveries,
  queueInvitationDeliveries,
} from './delivery';
import {
  cancelledInvitationEvent,
  type InvitationEvent,
  readableInvitationEvent,
} from './event-text';
import { loadEventLinks } from './meet-link';
import { type GuestEmailPolicy, hidesMemberEmails } from './guest-visibility';
import {
  dedupeGuests,
  reportedDelivery,
  reportedGuestCount,
  resolveGuests,
} from './resolve-guests';
import type { InvitationKind } from './snapshot';

export const MAX_GUESTS_PER_EVENT = 100;
export const MAX_GUESTS_PER_REQUEST = 50;

const DisplaySchema = z
  .object({
    allDay: z.boolean().optional(),
    timeZone: z
      .string()
      .max(100)
      .refine((value) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: value });
          return true;
        } catch {
          return false;
        }
      })
      .optional(),
  })
  .strict();

export const GuestInputSchema = z.discriminatedUnion('source', [
  z
    .object({
      source: z.literal('member'),
      userId: z.guid(),
      optional: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      source: z.literal('contact'),
      contactId: z.guid(),
      optional: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      source: z.literal('email'),
      email: z
        .email()
        .max(320)
        .transform((value) => value.trim().toLowerCase()),
      name: z.string().trim().max(200).optional(),
      optional: z.boolean().optional(),
    })
    .strict(),
]);
export type GuestInput = z.infer<typeof GuestInputSchema>;

export const AddGuestsSchema = z
  .object({
    guests: z.array(GuestInputSchema).min(1).max(MAX_GUESTS_PER_REQUEST),
    notify: z.boolean().default(true),
    display: DisplaySchema.optional(),
  })
  .strict();

export const InvitationSettingsPatchSchema = z
  .object({
    guestsCanModify: z.boolean().optional(),
    guestsCanInviteOthers: z.boolean().optional(),
    guestsCanSeeGuestList: z.boolean().optional(),
  })
  .strict();

export const NotifyGuestsSchema = z
  .object({
    kind: z.enum(['update', 'cancel']),
    display: DisplaySchema.optional(),
  })
  .strict();

export const GuestPatchSchema = z.object({ optional: z.boolean() }).strict();

async function loadNativeEvent(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  eventId: string
) {
  const event = await loadInvitationEvent(sbAdmin, wsId, eventId);
  assertNativeInvitationEvent(event);
  return event;
}

export async function getEventInvitation(
  sbAdmin: TypedSupabaseClient,
  input: { wsId: string; eventId: string; viewerUserId: string }
) {
  const event = await loadInvitationEvent(sbAdmin, input.wsId, input.eventId);
  const [{ data: settings, error }, guests] = await Promise.all([
    sbAdmin
      .schema('private')
      .from('calendar_event_invitation_settings')
      .select('*')
      .eq('event_id', input.eventId)
      .maybeSingle(),
    listEventGuests(sbAdmin, input.eventId),
  ]);
  if (error) throw error;
  const links = await loadEventLinks(sbAdmin, {
    wsId: input.wsId,
    event,
    meetMeetingId: settings?.meet_meeting_id ?? null,
    viewerUserId: input.viewerUserId,
  });
  return {
    settings,
    guests,
    links,
    native: !event.provider || event.provider === 'tuturuuu',
  };
}

async function queueAndDispatch(
  deps: InvitationDeliveryDeps,
  input: InvitationEvent & {
    actorUserId: string;
    kind: InvitationKind;
    recipients: GuestRow[];
    display?: z.infer<typeof DisplaySchema>;
  }
): Promise<QueueSummary> {
  const { sbAdmin } = deps;
  const settings = await ensureInvitationSettings(sbAdmin, {
    wsId: input.event.ws_id,
    eventId: input.event.id,
    organizerUserId: input.actorUserId,
  });
  // The manager who sends is the visible organizer and Reply-To, so no
  // manager can send under another member's name or address.
  const organizer = await loadOrganizerIdentity(sbAdmin, input.actorUserId);
  const guests = await listEventGuests(sbAdmin, input.event.id);
  const snapshot = buildInvitationSnapshot({
    event: input.event,
    encrypted: input.encrypted,
    settings,
    guests,
    organizer,
    display: input.display,
    hideMemberEmail: await hidesMemberEmails(sbAdmin, input.event.ws_id),
  });
  const summary = await queueInvitationDeliveries(deps, {
    snapshot,
    kind: input.kind,
    actorUserId: input.actorUserId,
    recipients: input.recipients.map((guest) => ({
      guestId: guest.id,
      email: guest.email,
    })),
  });
  if (summary.queued > 0) {
    await dispatchInvitationDeliveries(deps, {
      limit: Math.min(summary.queued + 5, 100),
    });
  }
  return summary;
}

export async function addEventGuests(
  deps: InvitationDeliveryDeps,
  input: {
    wsId: string;
    eventId: string;
    actorUserId: string;
    body: z.infer<typeof AddGuestsSchema>;
    /** What the caller may see of member and contact addresses. */
    emailPolicy: GuestEmailPolicy;
    decrypt: (event: CalendarEventRow) => Promise<CalendarEventRow>;
  }
) {
  const { sbAdmin } = deps;
  const stored = await loadNativeEvent(sbAdmin, input.wsId, input.eventId);
  // Refuse before a guest is stored, so a later attempt can still invite.
  const readable = input.body.notify
    ? await readableInvitationEvent(stored, input.decrypt)
    : null;
  const settings = await ensureInvitationSettings(sbAdmin, {
    wsId: input.wsId,
    eventId: input.eventId,
    organizerUserId: input.actorUserId,
  });
  const organizer = await loadOrganizerIdentity(
    sbAdmin,
    settings.organizer_user_id ?? input.actorUserId
  );

  const resolved = await resolveGuests(
    sbAdmin,
    input.wsId,
    input.body.guests,
    input.emailPolicy
  );
  const requested = resolved.filter((guest) => guest.email !== organizer.email);

  // The organizer is always the first guest row.
  await sbAdmin.schema('private').from('calendar_event_guests').upsert(
    {
      ws_id: input.wsId,
      event_id: input.eventId,
      email: organizer.email,
      display_name: organizer.name,
      user_id: organizer.userId,
      source: 'member',
      is_organizer: true,
      rsvp_status: 'accepted',
      responded_at: new Date().toISOString(),
      invited_by: input.actorUserId,
    },
    { onConflict: 'event_id,email', ignoreDuplicates: true }
  );

  const { data: inserted, error } = await sbAdmin
    .schema('private')
    .from('calendar_event_guests')
    .upsert(
      dedupeGuests(requested).map((guest) => ({
        ...guest,
        ws_id: input.wsId,
        event_id: input.eventId,
        invited_by: input.actorUserId,
      })),
      { onConflict: 'event_id,email', ignoreDuplicates: true }
    )
    .select('*');
  if (error) {
    if (error.code === '23514' && error.message.includes('guest limit'))
      throw new InvitationError(
        `An event can have at most ${MAX_GUESTS_PER_EVENT} guests`,
        400,
        'guest_limit'
      );
    throw error;
  }

  const added = inserted ?? [];
  if (added.length) {
    await sbAdmin
      .schema('private')
      .from('calendar_invite_audit')
      .insert(
        added.map((guest) => ({
          ws_id: input.wsId,
          event_id: input.eventId,
          guest_id: guest.id,
          actor_user_id: input.actorUserId,
          action: 'guest_added',
          detail: { source: guest.source },
        }))
      );
  }

  let delivery: QueueSummary | null = null;
  if (readable && added.length) {
    delivery = await queueAndDispatch(deps, {
      ...readable,
      actorUserId: input.actorUserId,
      kind: 'invite',
      recipients: added,
      display: input.body.display,
    });
  }
  // A typed address that matches a hidden guest, including the organizer,
  // must report like a new one.
  const redacted =
    input.emailPolicy.hideMemberEmail || !input.emailPolicy.canViewPrivateInfo;
  const addedCount = reportedGuestCount(resolved, added.length, redacted);
  return {
    added,
    addedCount,
    delivery: redacted
      ? reportedDelivery(delivery, addedCount - added.length, input.body.notify)
      : delivery,
  };
}

export async function removeEventGuest(
  deps: InvitationDeliveryDeps,
  input: {
    wsId: string;
    eventId: string;
    guestId: string;
    actorUserId: string;
    notify: boolean;
    decrypt: (event: CalendarEventRow) => Promise<CalendarEventRow>;
  }
) {
  const { sbAdmin } = deps;
  const stored = await loadNativeEvent(sbAdmin, input.wsId, input.eventId);
  const { data: guest, error } = await sbAdmin
    .schema('private')
    .from('calendar_event_guests')
    .select('*')
    .eq('id', input.guestId)
    .eq('event_id', input.eventId)
    .maybeSingle();
  if (error) throw error;
  if (!guest) throw new InvitationError('Guest not found', 404, 'not_found');
  if (guest.is_organizer)
    throw new InvitationError(
      'The organizer cannot be removed',
      400,
      'organizer'
    );

  if (input.notify && guest.last_invited_sequence !== null) {
    // Tell the removed guest the event is cancelled for them (RFC 5546).
    await queueAndDispatch(deps, {
      ...(await cancelledInvitationEvent(stored, input.decrypt)),
      actorUserId: input.actorUserId,
      kind: 'cancel',
      recipients: [guest],
    });
  }

  const { error: deleteError } = await sbAdmin
    .schema('private')
    .from('calendar_event_guests')
    .delete()
    .eq('id', guest.id);
  if (deleteError) throw deleteError;
  await sbAdmin.schema('private').from('calendar_invite_audit').insert({
    ws_id: input.wsId,
    event_id: input.eventId,
    guest_id: guest.id,
    actor_user_id: input.actorUserId,
    action: 'guest_removed',
  });
}

export async function updateEventGuest(
  sbAdmin: TypedSupabaseClient,
  input: { wsId: string; eventId: string; guestId: string; optional: boolean }
) {
  await loadNativeEvent(sbAdmin, input.wsId, input.eventId);
  const { data, error } = await sbAdmin
    .schema('private')
    .from('calendar_event_guests')
    .update({ is_optional: input.optional })
    .eq('id', input.guestId)
    .eq('event_id', input.eventId)
    .select('*')
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new InvitationError('Guest not found', 404, 'not_found');
  return data;
}

export async function updateInvitationSettings(
  sbAdmin: TypedSupabaseClient,
  input: {
    wsId: string;
    eventId: string;
    actorUserId: string;
    patch: z.infer<typeof InvitationSettingsPatchSchema>;
  }
) {
  await loadNativeEvent(sbAdmin, input.wsId, input.eventId);
  await ensureInvitationSettings(sbAdmin, {
    wsId: input.wsId,
    eventId: input.eventId,
    organizerUserId: input.actorUserId,
  });
  const update: {
    guests_can_modify?: boolean;
    guests_can_invite_others?: boolean;
    guests_can_see_guest_list?: boolean;
  } = {};
  if (input.patch.guestsCanModify !== undefined)
    update.guests_can_modify = input.patch.guestsCanModify;
  if (input.patch.guestsCanInviteOthers !== undefined)
    update.guests_can_invite_others = input.patch.guestsCanInviteOthers;
  if (input.patch.guestsCanSeeGuestList !== undefined)
    update.guests_can_see_guest_list = input.patch.guestsCanSeeGuestList;
  const { data, error } = await sbAdmin
    .schema('private')
    .from('calendar_event_invitation_settings')
    .update(update)
    .eq('event_id', input.eventId)
    .select('*')
    .single();
  if (error) throw error;
  await sbAdmin.schema('private').from('calendar_invite_audit').insert({
    ws_id: input.wsId,
    event_id: input.eventId,
    actor_user_id: input.actorUserId,
    action: 'settings_updated',
    detail: update,
  });
  return data;
}

/**
 * Send an update or cancellation to every invited guest. Bumps SEQUENCE so
 * calendar clients replace their copy (RFC 5546 §2.1.4).
 */
export async function notifyEventGuests(
  deps: InvitationDeliveryDeps,
  input: {
    wsId: string;
    eventId: string;
    actorUserId: string;
    kind: 'update' | 'cancel';
    display?: z.infer<typeof DisplaySchema>;
    decrypt: (event: CalendarEventRow) => Promise<CalendarEventRow>;
  }
): Promise<QueueSummary | null> {
  const { sbAdmin } = deps;
  const stored = await loadInvitationEvent(sbAdmin, input.wsId, input.eventId);
  if (stored.provider && stored.provider !== 'tuturuuu') return null;
  const { data: settings, error } = await sbAdmin
    .schema('private')
    .from('calendar_event_invitation_settings')
    .select('*')
    .eq('event_id', input.eventId)
    .maybeSingle();
  if (error) throw error;
  if (!settings) return null;
  // An event is cancelled once; repeat requests send nothing.
  if (input.kind === 'cancel' && settings.cancelled_at) return null;

  const guests = (await listEventGuests(sbAdmin, input.eventId)).filter(
    (guest) => !guest.is_organizer && guest.last_invited_sequence !== null
  );
  if (!guests.length) return null;

  // Read the text before anything is written. An update is refused when it
  // cannot be read; a cancellation is still sent, without the text.
  const readable =
    input.kind === 'cancel'
      ? await cancelledInvitationEvent(stored, input.decrypt)
      : await readableInvitationEvent(stored, input.decrypt);

  const { error: bumpError } = await sbAdmin
    .schema('private')
    .from('calendar_event_invitation_settings')
    .update({
      ical_sequence: settings.ical_sequence + 1,
      ...(input.kind === 'cancel'
        ? { cancelled_at: new Date().toISOString() }
        : {}),
    })
    .eq('event_id', input.eventId)
    .eq('ical_sequence', settings.ical_sequence);
  if (bumpError) throw bumpError;

  if (input.kind === 'cancel') {
    await sbAdmin.schema('private').from('calendar_invite_audit').insert({
      ws_id: input.wsId,
      event_id: input.eventId,
      actor_user_id: input.actorUserId,
      action: 'event_cancelled',
    });
    // Revoke outstanding RSVP links for a cancelled event.
    await sbAdmin
      .schema('private')
      .from('calendar_invite_tokens')
      .update({ revoked_at: new Date().toISOString() })
      .in(
        'guest_id',
        guests.map((guest) => guest.id)
      )
      .eq('purpose', 'rsvp')
      .is('revoked_at', null);
  }

  return queueAndDispatch(deps, {
    ...readable,
    actorUserId: input.actorUserId,
    kind: input.kind,
    recipients: guests,
    display: input.display,
  });
}
