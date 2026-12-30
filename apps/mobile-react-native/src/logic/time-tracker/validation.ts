// Matches apps/mobile/lib/features/time_tracker/utils/threshold.dart, widgets/missed_entry_dialog.dart, edit_session_dialog.dart, threshold_settings_dialog.dart, pomodoro_settings_dialog.dart, time_tracker_goals/goal_form_sheet.dart

import { parseTimestamp } from '../shared/zonedTime';
import type { PomodoroSettings } from './types';

export const MAX_PROOF_IMAGES = 5;

export const POMODORO_LIMITS = {
  focusMinutes: { min: 15, max: 60 },
  shortBreakMinutes: { min: 3, max: 15 },
  longBreakMinutes: { min: 10, max: 30 },
  sessionsUntilLongBreak: { min: 2, max: 6 },
} as const;

/** Translation keys verified in apps/mobile/lib/l10n/arb/app_en.arb. */
export type TimeTrackerValidationKey =
  | 'timerInvalidDuration'
  | 'timerProofOfWorkRequired'
  | 'timerTimeEditingRestricted'
  | 'timerThresholdWarningAll'
  | 'timerThresholdWarning'
  | 'timerWorkSession'
  | 'timerGoalsDailyValidation'
  | 'timerGoalsWeeklyValidation'
  | 'timerRequestsThresholdInvalid'
  | 'timerRequestsStatusChangeGracePeriodInvalid';

/**
 * Checks whether a session starting at `startTime` exceeds the workspace's
 * missed-entry approval threshold at `now`.
 * - `thresholdDays === null`: approval disabled -> `false`
 * - `thresholdDays === 0`: all entries require approval -> `true`
 * - `thresholdDays > 0`: true when `startTime < now - thresholdDays * 24h`
 */
export function exceedsThreshold(
  startTime: Date | string | null,
  thresholdDays: number | null,
  now: Date
): boolean {
  if (startTime === null || thresholdDays === null) {
    return false;
  }
  const start =
    startTime instanceof Date ? startTime : parseTimestamp(startTime);
  if (start === null) return false;
  if (thresholdDays === 0) return true;
  const cutoffMs = now.getTime() - thresholdDays * 86_400_000;
  return start.getTime() < cutoffMs;
}

export interface MissedEntryValidationInput {
  readonly title: string;
  readonly startTime: Date;
  readonly endTime: Date;
  readonly thresholdDays: number | null;
  readonly canBypassRequestApproval: boolean;
  readonly imageCount: number;
}

export interface MissedEntryValidationResult {
  readonly valid: boolean;
  readonly requiresApproval: boolean;
  readonly warningKey:
    | 'timerThresholdWarningAll'
    | 'timerThresholdWarning'
    | null;
  readonly errorKey: TimeTrackerValidationKey | null;
  readonly canAddMoreImages: boolean;
  readonly resolvedTitleFallbackKey: 'timerWorkSession' | null;
}

/** Validates the missed-entry / manual-entry form against duration, threshold, and proof rules. */
export function validateMissedEntryForm(
  input: MissedEntryValidationInput,
  now: Date
): MissedEntryValidationResult {
  const isOlder = exceedsThreshold(input.startTime, input.thresholdDays, now);
  const requiresApproval = isOlder && !input.canBypassRequestApproval;
  const warningKey = !requiresApproval
    ? null
    : input.thresholdDays === 0
      ? 'timerThresholdWarningAll'
      : 'timerThresholdWarning';
  const canAddMoreImages = input.imageCount < MAX_PROOF_IMAGES;
  const resolvedTitleFallbackKey =
    input.title.trim().length === 0 ? 'timerWorkSession' : null;

  if (input.endTime.getTime() <= input.startTime.getTime()) {
    return {
      valid: false,
      requiresApproval,
      warningKey,
      errorKey: 'timerInvalidDuration',
      canAddMoreImages,
      resolvedTitleFallbackKey,
    };
  }

  if (requiresApproval && input.imageCount <= 0) {
    return {
      valid: false,
      requiresApproval,
      warningKey,
      errorKey: 'timerProofOfWorkRequired',
      canAddMoreImages,
      resolvedTitleFallbackKey,
    };
  }

  return {
    valid: true,
    requiresApproval,
    warningKey,
    errorKey: null,
    canAddMoreImages,
    resolvedTitleFallbackKey,
  };
}

/** Checks whether a completed session's start/end timestamps may still be edited. */
export function canEditSessionTimes(
  originalStartTime: Date | string | null,
  thresholdDays: number | null,
  now: Date
): boolean {
  return !exceedsThreshold(originalStartTime, thresholdDays, now);
}

/** Validates session edits; locks timestamps when past threshold while permitting metadata edits. */
export function validateEditSessionForm(
  input: {
    readonly originalStartTime: Date | string | null;
    readonly editedStartTime: Date;
    readonly editedEndTime: Date;
    readonly thresholdDays: number | null;
  },
  now: Date
): {
  readonly valid: boolean;
  readonly canEditTimes: boolean;
  readonly restrictionKey: 'timerTimeEditingRestricted' | null;
  readonly errorKey: 'timerInvalidDuration' | null;
} {
  const canEdit = canEditSessionTimes(
    input.originalStartTime,
    input.thresholdDays,
    now
  );
  const durationValid =
    !canEdit || input.editedEndTime.getTime() > input.editedStartTime.getTime();
  return {
    valid: durationValid,
    canEditTimes: canEdit,
    restrictionKey: canEdit ? null : 'timerTimeEditingRestricted',
    errorKey: durationValid ? null : 'timerInvalidDuration',
  };
}

function parseStrictInteger(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export type GoalFormValidationResult =
  | {
      readonly ok: true;
      readonly categoryId: string | null;
      readonly dailyGoalMinutes: number;
      readonly weeklyGoalMinutes: number | null;
      readonly isActive: boolean;
    }
  | {
      readonly ok: false;
      readonly errorKey:
        | 'timerGoalsDailyValidation'
        | 'timerGoalsWeeklyValidation';
    };

/** Validates daily and optional weekly time-tracking goal inputs. */
export function validateGoalForm(input: {
  readonly categorySelection: string;
  readonly dailyText: string;
  readonly weeklyText: string;
  readonly isActive: boolean;
}): GoalFormValidationResult {
  const daily = parseStrictInteger(input.dailyText);
  if (daily === null || daily <= 0) {
    return { ok: false, errorKey: 'timerGoalsDailyValidation' };
  }

  const weeklyTrimmed = input.weeklyText.trim();
  const weekly =
    weeklyTrimmed.length === 0 ? null : parseStrictInteger(weeklyTrimmed);
  if (weeklyTrimmed.length > 0 && (weekly === null || weekly <= 0)) {
    return { ok: false, errorKey: 'timerGoalsWeeklyValidation' };
  }

  return {
    ok: true,
    categoryId:
      input.categorySelection === 'general' ||
      input.categorySelection.trim().length === 0
        ? null
        : input.categorySelection,
    dailyGoalMinutes: daily,
    weeklyGoalMinutes: weekly,
    isActive: input.isActive,
  };
}

export type ThresholdSettingsValidationResult =
  | {
      readonly ok: true;
      readonly thresholdDays: number | null;
      readonly statusChangeGracePeriodMinutes: number;
    }
  | {
      readonly ok: false;
      readonly errorKey:
        | 'timerRequestsThresholdInvalid'
        | 'timerRequestsStatusChangeGracePeriodInvalid';
    };

/** Validates workspace threshold days and status-change grace period minutes. */
export function validateThresholdSettingsForm(input: {
  readonly noApprovalNeeded: boolean;
  readonly thresholdText: string;
  readonly gracePeriodMinutesText: string;
}): ThresholdSettingsValidationResult {
  let thresholdDays: number | null = null;
  if (!input.noApprovalNeeded) {
    const parsed = parseStrictInteger(input.thresholdText);
    if (parsed === null || parsed < 0) {
      return { ok: false, errorKey: 'timerRequestsThresholdInvalid' };
    }
    thresholdDays = parsed;
  }

  const grace = parseStrictInteger(input.gracePeriodMinutesText);
  if (grace === null || grace < 0) {
    return {
      ok: false,
      errorKey: 'timerRequestsStatusChangeGracePeriodInvalid',
    };
  }

  return {
    ok: true,
    thresholdDays,
    statusChangeGracePeriodMinutes: grace,
  };
}

/** Checks whether Pomodoro settings stay within the slider bounds. */
export function isPomodoroSettingsValid(settings: PomodoroSettings): boolean {
  const inRange = (val: number, min: number, max: number): boolean =>
    Number.isInteger(val) && val >= min && val <= max;
  return (
    inRange(
      settings.focusMinutes,
      POMODORO_LIMITS.focusMinutes.min,
      POMODORO_LIMITS.focusMinutes.max
    ) &&
    inRange(
      settings.shortBreakMinutes,
      POMODORO_LIMITS.shortBreakMinutes.min,
      POMODORO_LIMITS.shortBreakMinutes.max
    ) &&
    inRange(
      settings.longBreakMinutes,
      POMODORO_LIMITS.longBreakMinutes.min,
      POMODORO_LIMITS.longBreakMinutes.max
    ) &&
    inRange(
      settings.sessionsUntilLongBreak,
      POMODORO_LIMITS.sessionsUntilLongBreak.min,
      POMODORO_LIMITS.sessionsUntilLongBreak.max
    )
  );
}

/** Checks whether an approved/rejected request is still within its revert grace period. */
export function isRequestGracePeriodActive(
  decidedAt: Date | string | null,
  gracePeriodMinutes: number,
  now: Date
): boolean {
  if (gracePeriodMinutes <= 0 || decidedAt === null) return false;
  const decided =
    decidedAt instanceof Date ? decidedAt : parseTimestamp(decidedAt);
  if (decided === null) return false;
  return now.getTime() < decided.getTime() + gracePeriodMinutes * 60_000;
}
