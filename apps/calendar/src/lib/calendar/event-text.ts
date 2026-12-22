import { hasUnreadableEventText } from '@tuturuuu/utils/encryption/stored-text';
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
