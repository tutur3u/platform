const WORKSPACE_CALENDAR_EVENT_LIMITS = {
  title: 255,
  description: 10000,
  location: 1000,
} as const;

const WORKSPACE_CALENDAR_EVENT_BYTE_LIMITS = {
  title: WORKSPACE_CALENDAR_EVENT_LIMITS.title * 4,
  description: WORKSPACE_CALENDAR_EVENT_LIMITS.description * 4,
  location: WORKSPACE_CALENDAR_EVENT_LIMITS.location * 4,
} as const;

const textEncoder = new TextEncoder();

const ENCRYPTED_FIELD_OVERHEAD_BYTES = 28;

/** Drop half of a surrogate pair that a cut left at the end. */
function withoutSplitCharacter(text: string): string {
  return text.replace(/[\uD800-\uDBFF]$/u, '');
}

function getBase64EncodedLength(byteLength: number): number {
  return Math.ceil(byteLength / 3) * 4;
}

function clampTextField(
  value: string | null | undefined,
  charLimit: number,
  byteLimit: number
): string | null | undefined {
  if (typeof value !== 'string') {
    return value;
  }

  if (
    value.length <= charLimit &&
    textEncoder.encode(value).length <= byteLimit
  ) {
    return value;
  }

  let low = 0;
  let high = Math.min(value.length, charLimit);
  let best = '';

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = value.slice(0, mid);

    if (textEncoder.encode(candidate).length <= byteLimit) {
      best = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return withoutSplitCharacter(best);
}

/** The longest text whose stored encrypted form fits the character limit. */
function clampTextForEncryptedStorage(
  value: string | null | undefined,
  storedCharLimit: number
): string | null | undefined {
  if (typeof value !== 'string') {
    return value;
  }

  const fits = (text: string) =>
    getBase64EncodedLength(
      textEncoder.encode(text).length + ENCRYPTED_FIELD_OVERHEAD_BYTES
    ) <= storedCharLimit;

  if (fits(value)) {
    return value;
  }

  let low = 0;
  let high = value.length;
  let best = '';

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = value.slice(0, mid);

    if (fits(candidate)) {
      best = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return withoutSplitCharacter(best);
}

type CalendarEventText = {
  title?: string | null;
  description?: string | null;
  location?: string | null;
};

export function sanitizeWorkspaceCalendarEventFields<
  T extends CalendarEventText,
>(event: T): T {
  return {
    ...event,
    // Only when present: a bulk upsert would store a missing value as null.
    ...('title' in event
      ? {
          title: clampTextField(
            event.title,
            WORKSPACE_CALENDAR_EVENT_LIMITS.title,
            WORKSPACE_CALENDAR_EVENT_BYTE_LIMITS.title
          ),
        }
      : {}),
    ...('description' in event
      ? {
          description: clampTextField(
            event.description,
            WORKSPACE_CALENDAR_EVENT_LIMITS.description,
            WORKSPACE_CALENDAR_EVENT_BYTE_LIMITS.description
          ),
        }
      : {}),
    ...('location' in event
      ? {
          location: clampTextField(
            event.location,
            WORKSPACE_CALENDAR_EVENT_LIMITS.location,
            WORKSPACE_CALENDAR_EVENT_BYTE_LIMITS.location
          ),
        }
      : {}),
  };
}

export function clampWorkspaceCalendarPlaintextForEncryptedStorage<
  T extends CalendarEventText,
>(event: T): T {
  return {
    ...event,
    ...('title' in event
      ? {
          title: clampTextForEncryptedStorage(
            event.title,
            WORKSPACE_CALENDAR_EVENT_LIMITS.title
          ),
        }
      : {}),
    ...('description' in event
      ? {
          description: clampTextForEncryptedStorage(
            event.description,
            WORKSPACE_CALENDAR_EVENT_LIMITS.description
          ),
        }
      : {}),
    ...('location' in event
      ? {
          location: clampTextForEncryptedStorage(
            event.location,
            WORKSPACE_CALENDAR_EVENT_LIMITS.location
          ),
        }
      : {}),
  };
}

export {
  WORKSPACE_CALENDAR_EVENT_BYTE_LIMITS,
  WORKSPACE_CALENDAR_EVENT_LIMITS,
};
