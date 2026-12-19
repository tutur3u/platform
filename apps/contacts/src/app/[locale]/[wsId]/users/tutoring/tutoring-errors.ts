/** `code` the tutoring API answers with when the weak-content policy denies a write. */
export const TUTORING_CONTENT_RESTRICTED = 'TUTORING_CONTENT_RESTRICTED';

export function isTutoringContentRestricted(error: unknown) {
  return (
    error instanceof Error &&
    (error as { code?: unknown }).code === TUTORING_CONTENT_RESTRICTED
  );
}

/** `code` the tutoring API answers with when the class is excluded from tutoring. */
export const TUTORING_GROUP_EXCLUDED = 'TUTORING_GROUP_EXCLUDED';

export function isTutoringGroupExcludedError(error: unknown) {
  return (
    error instanceof Error &&
    (error as { code?: unknown }).code === TUTORING_GROUP_EXCLUDED
  );
}

/** `code` the tutoring API answers with when a session overlaps a booking. */
export const TUTORING_SCHEDULING_CONFLICT = 'SCHEDULING_CONFLICT';

interface ConflictEntry {
  conflictType: 'teacher' | 'student';
  sessionDate: string;
  startTime: string;
  durationMinutes: number;
}

function firstConflict(error: unknown): ConflictEntry | null {
  if (
    !(error instanceof Error) ||
    (error as { code?: unknown }).code !== TUTORING_SCHEDULING_CONFLICT
  )
    return null;
  const conflicts = (error as { conflicts?: unknown }).conflicts;
  const first: unknown = Array.isArray(conflicts) ? conflicts[0] : null;
  if (!first || typeof first !== 'object') return null;
  const entry = first as Record<string, unknown>;
  if (
    (entry.conflictType !== 'teacher' && entry.conflictType !== 'student') ||
    typeof entry.sessionDate !== 'string' ||
    typeof entry.startTime !== 'string' ||
    typeof entry.durationMinutes !== 'number'
  )
    return null;
  return entry as unknown as ConflictEntry;
}

interface ConflictSlot {
  sessionDate: string;
  startTime: string;
  durationMinutes: number;
}

export interface TutoringConflictNotice {
  conflictType: 'teacher' | 'student';
  /** 1-based number of the draft session that clashed, when it can be matched. */
  slot: number | null;
  /** `DD/MM/YYYY`, as the date field shows it. */
  date: string;
  /** `HH:MM`. */
  time: string;
  duration: number;
}

function displayDate(isoDate: string) {
  const [year, month, day] = isoDate.split('-');
  return year && month && day ? `${day}/${month}/${year}` : isoDate;
}

/**
 * The first clash a scheduling-conflict refusal (`TutoringSchedulingConflictError`
 * from the internal API) names, matched back to the draft session it came
 * from so the toast can point at it. Any other error gives `null`.
 */
export function tutoringConflictNotice(
  error: unknown,
  slots: ConflictSlot[]
): TutoringConflictNotice | null {
  const conflict = firstConflict(error);
  if (!conflict) return null;
  const time = conflict.startTime.slice(0, 5);
  const index = slots.findIndex(
    (slot) =>
      slot.sessionDate === conflict.sessionDate &&
      slot.startTime.slice(0, 5) === time &&
      slot.durationMinutes === conflict.durationMinutes
  );
  return {
    conflictType: conflict.conflictType,
    date: displayDate(conflict.sessionDate),
    duration: conflict.durationMinutes,
    slot: index >= 0 ? index + 1 : null,
    time,
  };
}
