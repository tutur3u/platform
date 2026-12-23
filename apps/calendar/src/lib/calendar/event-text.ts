import {
  decryptField,
  EncryptionUnavailableError,
} from '@tuturuuu/utils/encryption';
import {
  hasUnreadableEventText,
  looksLikeEncryptedText,
} from '@tuturuuu/utils/encryption/stored-text';
import { NextResponse } from 'next/server';

type EventText = {
  title?: string | null;
  description?: string | null;
  location?: string | null;
  is_encrypted?: boolean | null;
};

export const EVENT_TEXT_UNAVAILABLE_MESSAGE =
  'Event text cannot be read: encryption key unavailable';

/**
 * Whether the text of a stored event could not be decrypted: either there was
 * no key, or the key does not fit. Such text must not leave this workspace.
 */
export function isEventTextUnavailable(
  stored: EventText,
  decrypted: EventText
): boolean {
  if (!stored.is_encrypted) return false;
  return (
    decrypted.is_encrypted === true || hasUnreadableEventText(stored, decrypted)
  );
}

const TOO_LONG_TO_MOVE =
  'This event has a title, description or location that is too long to move here. Shorten it in its current calendar first.';
const TOO_LONG_TO_EDIT =
  'This text is longer in its original calendar than it can be here. Change it there.';

/** The text of an external event does not fit in this calendar. */
export class EventTextTooLongError extends Error {
  constructor(attempt: 'move' | 'edit' = 'move') {
    super(attempt === 'move' ? TOO_LONG_TO_MOVE : TOO_LONG_TO_EDIT);
    this.name = 'EventTextTooLongError';
  }
}

export function eventKeyUnavailableResponse() {
  return NextResponse.json(
    {
      error:
        'Cannot update encrypted event: encryption key unavailable. Please contact your workspace administrator.',
      code: 'E2EE_KEY_UNAVAILABLE',
    },
    { status: 400 }
  );
}

const TEXT_FIELDS = ['title', 'description', 'location'] as const;

/** Whether an edit has text in the form of encrypted text. Needs no key. */
export function mayContainEncryptedText(updates: EventText): boolean {
  return TEXT_FIELDS.some((field) =>
    looksLikeEncryptedText(updates[field] ?? '')
  );
}

/**
 * Whether an edit contains the stored form of an encrypted text instead of
 * readable text: the current stored value, or, when the workspace key is
 * given, any value that this key opens.
 */
export function hasEncryptedEventUpdate(
  updates: EventText,
  stored: EventText,
  workspaceKey?: Buffer | null
): boolean {
  return TEXT_FIELDS.some((field) => {
    const text = updates[field];
    if (!text || !looksLikeEncryptedText(text)) return false;
    return (
      (stored.is_encrypted === true && text === stored[field]) ||
      (!!workspaceKey && decryptField(text, workspaceKey) !== text)
    );
  });
}

export type ProviderEventField = (typeof TEXT_FIELDS)[number] | 'time';

type EventTime = { start_at?: string; end_at?: string };

function sameInstant(next: string, current: string | undefined) {
  return !!current && Date.parse(next) === Date.parse(current);
}

/** The parts of an event that an edit really changes. */
export function changedProviderFields(
  updates: Omit<EventText, 'is_encrypted'> & EventTime,
  current: Omit<EventText, 'is_encrypted'> & EventTime
): ProviderEventField[] {
  const changed: ProviderEventField[] = TEXT_FIELDS.filter((field) => {
    const next = updates[field];
    return next !== undefined && (next ?? '') !== (current[field] ?? '');
  });
  if (
    (updates.start_at !== undefined &&
      !sameInstant(updates.start_at, current.start_at)) ||
    (updates.end_at !== undefined &&
      !sameInstant(updates.end_at, current.end_at))
  )
    changed.push('time');
  return changed;
}

/** The answer to an edit that failed because of the event text, or null. */
export function eventTextErrorResponse(error: unknown) {
  if (error instanceof EncryptionUnavailableError)
    return eventKeyUnavailableResponse();
  if (error instanceof EventTextTooLongError)
    return NextResponse.json(
      { error: error.message, code: 'EVENT_TEXT_TOO_LONG' },
      { status: 409 }
    );
  return null;
}
