import { isEventTextUnavailable } from '../event-text';
import { type CalendarEventRow, InvitationError } from './context';

export type InvitationEvent = {
  /** The event with readable text. */
  event: CalendarEventRow;
  /** Whether the event is stored encrypted. */
  encrypted: boolean;
};

type Decrypt = (event: CalendarEventRow) => Promise<CalendarEventRow>;

/** The event for an invitation or update, which needs its readable text. */
export async function readableInvitationEvent(
  stored: CalendarEventRow,
  decrypt: Decrypt
): Promise<InvitationEvent> {
  const event = await decrypt(stored);
  if (isEventTextUnavailable(stored, event))
    throw new InvitationError(
      'The text of this event cannot be read right now. Try again later',
      503,
      'E2EE_KEY_UNAVAILABLE'
    );
  return { event, encrypted: stored.is_encrypted === true };
}

/**
 * The event for a cancellation. Guests must hear that an event is cancelled
 * even when its text cannot be read, so it is then sent without the text.
 */
export async function cancelledInvitationEvent(
  stored: CalendarEventRow,
  decrypt: Decrypt
): Promise<InvitationEvent> {
  try {
    return await readableInvitationEvent(stored, decrypt);
  } catch (error) {
    console.warn('Calendar invitations: cancellation sent without text', {
      code: (error as { code?: string } | null)?.code,
    });
    return {
      event: { ...stored, title: '', description: '', location: null },
      encrypted: stored.is_encrypted === true,
    };
  }
}
