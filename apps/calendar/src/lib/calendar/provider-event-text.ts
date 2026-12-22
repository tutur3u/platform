import type { calendar_v3 } from '@tuturuuu/google';
import { clampWorkspaceCalendarPlaintextForEncryptedStorage } from '@tuturuuu/utils/encryption/event-text-limits';
import { EventTextTooLongError, type ProviderEventField } from './event-text';

type EventText = {
  title?: string | null;
  description?: string | null;
  location?: string | null;
};

const TEXT_FIELDS = ['title', 'description', 'location'] as const;

/** Text fields of which a copy holds only the beginning. */
function shortenedFields(original: EventText, copy: EventText) {
  return TEXT_FIELDS.filter((field) => {
    const full = original[field] ?? '';
    // A cut inside an emoji leaves a replacement character at the end.
    const kept = (copy[field] ?? '').replace(/\uFFFD$/u, '');
    return kept !== '' && full.length > kept.length && full.startsWith(kept);
  });
}

export function googleEventText(event: calendar_v3.Schema$Event): EventText {
  return {
    title: event.summary,
    description: event.description,
    location: event.location,
  };
}

export function microsoftEventText(event: {
  subject?: string | null;
  body?: { content?: string | null } | null;
  location?: { displayName?: string | null } | null;
}): EventText {
  return {
    title: event.subject,
    description: event.body?.content,
    location: event.location?.displayName,
  };
}

/**
 * The event with the full text of its provider copy in every field that is
 * stored here in a shortened form, except in fields that the edit changes.
 */
export function withFullProviderText<T extends EventText>(
  event: T,
  original: EventText,
  changedFields: ProviderEventField[] = []
): T {
  const full: EventText = {};
  for (const field of shortenedFields(original, event))
    if (!changedFields.includes(field)) full[field] = original[field];
  return { ...event, ...full };
}

/**
 * Refuse to give up the provider copy of an event whose text is too long to
 * be stored here in full.
 */
export function assertProviderTextFits(
  event: EventText,
  original: EventText,
  changedFields: ProviderEventField[] = []
) {
  const stored = clampWorkspaceCalendarPlaintextForEncryptedStorage(original);
  const tooLong = shortenedFields(original, stored);
  if (
    shortenedFields(original, event).some(
      (field) => tooLong.includes(field) && !changedFields.includes(field)
    )
  )
    throw new EventTextTooLongError();
}
