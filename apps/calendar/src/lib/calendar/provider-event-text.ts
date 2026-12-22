import type { calendar_v3 } from '@tuturuuu/google';
import { clampWorkspaceCalendarPlaintextForEncryptedStorage } from '@tuturuuu/utils/encryption/event-text-limits';
import { EventTextTooLongError, type ProviderEventField } from './event-text';

/** Text of the original that has to be stored, because the stored one is older. */
export type NewerProviderText = Partial<
  Record<'title' | 'description' | 'location', string>
>;

type EventText = {
  title?: string | null;
  description?: string | null;
  location?: string | null;
};

const TEXT_FIELDS = ['title', 'description', 'location'] as const;

/** Text fields that an edit leaves alone and that differ from the original. */
function outdatedFields(
  original: EventText,
  copy: EventText,
  changedFields: ProviderEventField[]
) {
  return TEXT_FIELDS.filter(
    (field) =>
      !changedFields.includes(field) &&
      (original[field] ?? '') !== (copy[field] ?? '')
  );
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
 * The event with the text of its provider copy, except in fields that the edit
 * changes. Text stored here can be shortened or older than the original.
 */
export function withProviderText<T extends EventText>(
  event: T,
  original: EventText,
  changedFields: ProviderEventField[] = []
): T {
  const text: EventText = {};
  for (const field of outdatedFields(original, event, changedFields))
    text[field] = original[field];
  return { ...event, ...text };
}

/**
 * The text of the original that replaces older stored text. An original without
 * a title changes nothing here, because a stored event always has one.
 */
export function newerProviderText(
  event: EventText,
  original: EventText,
  changedFields: ProviderEventField[] = []
): NewerProviderText {
  const text: NewerProviderText = {};
  for (const field of outdatedFields(original, event, changedFields))
    text[field] = original[field] ?? '';
  if (!text.title) delete text.title;
  return text;
}

/**
 * Refuse to give up the provider copy of an event whose text differs from the
 * text stored here and is too long to be stored in full.
 */
export function assertProviderTextFits(
  event: EventText,
  original: EventText,
  changedFields: ProviderEventField[] = []
) {
  const stored = clampWorkspaceCalendarPlaintextForEncryptedStorage(original);
  if (
    outdatedFields(original, event, changedFields).some(
      (field) => stored[field] !== original[field]
    )
  )
    throw new EventTextTooLongError();
}
