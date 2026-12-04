import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
} from './client';
import {
  getTutoringCampusChoices,
  TUTORING_CAMPUS_LABEL_MAX_LENGTH,
} from './tutoring-campus-options';
import { getTutoringCampus, type TutoringPolicy } from './tutoring-policy';

export const TUTORING_LEARNER_NOTE_MAX_LENGTH = 500;

/**
 * Per-learner tutoring settings. `campusLabel` is where the learner is
 * tutored, which may differ from their class campus. Empty
 * `availableWeekdays` means every weekday (JavaScript weekdays, Sunday is 0).
 */
export interface TutoringLearnerPreferences {
  campusLabel: string | null;
  availableWeekdays: number[];
  skipAbsenceMakeUp: boolean;
  note: string | null;
}

export const EMPTY_TUTORING_LEARNER_PREFERENCES: TutoringLearnerPreferences = {
  campusLabel: null,
  availableWeekdays: [],
  skipAbsenceMakeUp: false,
  note: null,
};

export interface TutoringLearnerPreferencesRow {
  campus_label: string | null;
  available_weekdays: number[] | null;
  skip_absence_make_up: boolean;
  note: string | null;
}

/** Sorted, distinct weekdays 0-6; null when any value is not one. */
export function normalizeTutoringWeekdays(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length > 7) return null;
  const days = new Set<number>();
  for (const day of value) {
    if (!Number.isInteger(day) || day < 0 || day > 6) return null;
    days.add(day);
  }
  if (days.size !== value.length) return null;
  return [...days].sort((a, b) => a - b);
}

export function fromTutoringLearnerPreferencesRow(
  row: TutoringLearnerPreferencesRow | null | undefined
): TutoringLearnerPreferences {
  if (!row) return EMPTY_TUTORING_LEARNER_PREFERENCES;
  return {
    campusLabel: row.campus_label?.trim() || null,
    availableWeekdays:
      normalizeTutoringWeekdays(row.available_weekdays ?? []) ?? [],
    skipAbsenceMakeUp: row.skip_absence_make_up,
    note: row.note?.trim() || null,
  };
}

export type TutoringLearnerPreferencesParseResult =
  | { ok: true; value: TutoringLearnerPreferences }
  | { ok: false; error: 'invalid' | 'unknown_campus' };

/**
 * Validate a preferences write. The campus must be one of the workspace
 * campus choices (the policy list plus labels mapped to classes), or the
 * label the learner already has, so an older label is never forced off.
 */
export function parseTutoringLearnerPreferencesInput(
  value: unknown,
  policy: { campusByGroupId: Record<string, string>; campusOptions?: string[] },
  currentCampus: string | null = null
): TutoringLearnerPreferencesParseResult {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return { ok: false, error: 'invalid' };
  const input = value as Record<string, unknown>;
  const weekdays = normalizeTutoringWeekdays(input.availableWeekdays ?? []);
  if (!weekdays) return { ok: false, error: 'invalid' };
  if (
    input.skipAbsenceMakeUp !== undefined &&
    typeof input.skipAbsenceMakeUp !== 'boolean'
  )
    return { ok: false, error: 'invalid' };

  const rawCampus = input.campusLabel ?? null;
  if (rawCampus !== null && typeof rawCampus !== 'string')
    return { ok: false, error: 'invalid' };
  const campusLabel = rawCampus?.trim() || null;
  if (campusLabel && campusLabel.length > TUTORING_CAMPUS_LABEL_MAX_LENGTH)
    return { ok: false, error: 'invalid' };
  if (
    campusLabel &&
    campusLabel !== currentCampus &&
    !getTutoringCampusChoices(policy).includes(campusLabel)
  )
    return { ok: false, error: 'unknown_campus' };

  const rawNote = input.note ?? null;
  if (rawNote !== null && typeof rawNote !== 'string')
    return { ok: false, error: 'invalid' };
  const note = rawNote?.trim() || null;
  if (note && note.length > TUTORING_LEARNER_NOTE_MAX_LENGTH)
    return { ok: false, error: 'invalid' };

  return {
    ok: true,
    value: {
      campusLabel,
      availableWeekdays: weekdays,
      skipAbsenceMakeUp: input.skipAbsenceMakeUp === true,
      note,
    },
  };
}

/**
 * The campus a session is tutored at: the learner's tutoring campus, then the
 * class campus mapping, then a clear CS1/CS2 marker in the class name.
 */
export function resolveTutoringSessionCampus(
  policy: TutoringPolicy,
  groupId: string,
  groupName: string | null | undefined,
  learnerCampus: string | null | undefined
) {
  return learnerCampus?.trim() || getTutoringCampus(policy, groupId, groupName);
}

/** Whether the learner can attend tutoring on this `YYYY-MM-DD` date. */
export function isTutoringDateAvailable(
  availableWeekdays: readonly number[] | null | undefined,
  date: string
) {
  if (!availableWeekdays?.length) return true;
  return availableWeekdays.includes(new Date(`${date}T12:00:00Z`).getUTCDay());
}

/** Whether the row stores anything beyond the defaults. */
export function hasTutoringLearnerPreferences(
  preferences: TutoringLearnerPreferences
) {
  return Boolean(
    preferences.campusLabel ||
    preferences.availableWeekdays.length ||
    preferences.skipAbsenceMakeUp ||
    preferences.note
  );
}

export interface TutoringLearnerPreferencesResponse {
  preferences: TutoringLearnerPreferences;
  canEdit: boolean;
  campusChoices: string[];
  /** False until the preferences table exists; the section is then read-only. */
  available: boolean;
}

function preferencesPath(workspaceId: string, userId: string) {
  return `/api/v1/workspaces/${encodePathSegment(workspaceId)}/tutoring/learners/${encodePathSegment(userId)}/preferences`;
}

export async function getTutoringLearnerPreferences(
  workspaceId: string,
  userId: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<TutoringLearnerPreferencesResponse>(
    preferencesPath(workspaceId, userId),
    { cache: 'no-store' }
  );
}

export async function updateTutoringLearnerPreferences(
  workspaceId: string,
  userId: string,
  preferences: TutoringLearnerPreferences,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{
    preferences: TutoringLearnerPreferences;
  }>(preferencesPath(workspaceId, userId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(preferences),
  });
}
