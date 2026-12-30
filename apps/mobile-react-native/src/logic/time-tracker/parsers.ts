// Matches apps/mobile/lib/data/models/time_tracking/*.dart

import {
  asBooleanOrDefault,
  asNullableBoolean,
  asNullableInt,
  asNullableString,
  asRequiredString,
  asStringOrDefault,
  expectRecord,
  isRecord,
} from '../shared/json';
import { parseTimestamp } from '../shared/zonedTime';
import type {
  ApprovalStatus,
  DailyActivity,
  PomodoroPhase,
  PomodoroRun,
  PomodoroSettings,
  PomodoroState,
  TimeTrackerStats,
  TimeTrackingBreak,
  TimeTrackingCategory,
  TimeTrackingGoal,
  TimeTrackingPeriodBreakdown,
  TimeTrackingPeriodStats,
  TimeTrackingRequest,
  TimeTrackingSession,
  TimeTrackingSessionPage,
} from './types';

export function parseSession(raw: unknown): TimeTrackingSession {
  const obj = expectRecord(raw, 'TimeTrackingSession');
  const categoryObj = isRecord(obj['category']) ? obj['category'] : null;
  return {
    id: asRequiredString(obj['id'], 'session.id'),
    title: asNullableString(obj['title']),
    description: asNullableString(obj['description']),
    categoryId: asNullableString(obj['category_id']),
    categoryName:
      asNullableString(obj['category_name']) ??
      (categoryObj !== null ? asNullableString(categoryObj['name']) : null),
    categoryColor:
      asNullableString(obj['category_color']) ??
      (categoryObj !== null ? asNullableString(categoryObj['color']) : null),
    startTime: asNullableString(obj['start_time']),
    endTime: asNullableString(obj['end_time']),
    wsId: asNullableString(obj['ws_id']),
    userId: asNullableString(obj['user_id']),
    taskId: asNullableString(obj['task_id']),
    parentSessionId: asNullableString(obj['parent_session_id']),
    isRunningFlag: asNullableBoolean(obj['is_running']),
    durationSeconds: asNullableInt(obj['duration_seconds']),
    wasResumed: asBooleanOrDefault(obj['was_resumed'], false),
    pendingApproval: asBooleanOrDefault(obj['pending_approval'], false),
    createdAt: asNullableString(obj['created_at']),
  };
}

export function parseSessionPage(raw: unknown): TimeTrackingSessionPage {
  const obj = expectRecord(raw, 'TimeTrackingSessionPage');
  const rawSessions = Array.isArray(obj['sessions']) ? obj['sessions'] : [];
  return {
    sessions: rawSessions.map(parseSession),
    hasMore: asBooleanOrDefault(obj['hasMore'], false),
    nextCursor: asNullableString(obj['nextCursor']),
  };
}

export function parseBreak(raw: unknown): TimeTrackingBreak {
  const obj = expectRecord(raw, 'TimeTrackingBreak');
  return {
    id: asRequiredString(obj['id'], 'break.id'),
    sessionId: asNullableString(obj['session_id']),
    breakTypeId: asNullableString(obj['break_type_id']),
    breakTypeName: asNullableString(obj['break_type_name']),
    breakStart: asNullableString(obj['break_start']),
    breakEnd: asNullableString(obj['break_end']),
    breakDurationSeconds: asNullableInt(obj['break_duration_seconds']),
    notes: asNullableString(obj['notes']),
    createdBy: asNullableString(obj['created_by']),
  };
}

export function parseTimeCategory(raw: unknown): TimeTrackingCategory {
  const obj = expectRecord(raw, 'TimeTrackingCategory');
  return {
    id: asRequiredString(obj['id'], 'category.id'),
    name: asNullableString(obj['name']),
    color: asNullableString(obj['color']),
    description: asNullableString(obj['description']),
    wsId: asNullableString(obj['ws_id']),
  };
}

export function parseGoal(raw: unknown): TimeTrackingGoal {
  const obj = expectRecord(raw, 'TimeTrackingGoal');
  const categoryRaw = obj['category'];
  return {
    id: asRequiredString(obj['id'], 'goal.id'),
    wsId: asRequiredString(obj['ws_id'], 'goal.ws_id'),
    userId: asRequiredString(obj['user_id'], 'goal.user_id'),
    categoryId: asNullableString(obj['category_id']),
    dailyGoalMinutes: asNullableInt(obj['daily_goal_minutes']) ?? 0,
    weeklyGoalMinutes: asNullableInt(obj['weekly_goal_minutes']),
    isActive: asBooleanOrDefault(obj['is_active'], true),
    category: isRecord(categoryRaw) ? parseTimeCategory(categoryRaw) : null,
  };
}

function parseDailyActivity(raw: unknown): DailyActivity {
  const obj = expectRecord(raw, 'DailyActivity');
  return {
    date: asRequiredString(obj['date'], 'dailyActivity.date'),
    duration: asNullableInt(obj['duration']) ?? 0,
    sessions: asNullableInt(obj['sessions']) ?? 0,
  };
}

/** Parses both camelCase (API response) and snake_case (cached model) stats payloads. */
export function parseTimeTrackerStats(raw: unknown): TimeTrackerStats {
  const obj = expectRecord(raw, 'TimeTrackerStats');
  const rawDaily = Array.isArray(obj['dailyActivity'])
    ? obj['dailyActivity']
    : Array.isArray(obj['daily_activity'])
      ? obj['daily_activity']
      : [];
  return {
    todayTime:
      asNullableInt(obj['todayTime']) ?? asNullableInt(obj['today_time']) ?? 0,
    weekTime:
      asNullableInt(obj['weekTime']) ?? asNullableInt(obj['week_time']) ?? 0,
    monthTime:
      asNullableInt(obj['monthTime']) ?? asNullableInt(obj['month_time']) ?? 0,
    streak: asNullableInt(obj['streak']) ?? 0,
    dailyActivity: rawDaily.map(parseDailyActivity),
  };
}

export function parsePeriodStats(raw: unknown): TimeTrackingPeriodStats {
  const obj = expectRecord(raw, 'TimeTrackingPeriodStats');
  const rawBreakdown = Array.isArray(obj['breakdown']) ? obj['breakdown'] : [];
  const breakdown: TimeTrackingPeriodBreakdown[] = rawBreakdown.map((item) => {
    const rec = expectRecord(item, 'TimeTrackingPeriodBreakdown');
    return {
      name: asStringOrDefault(rec['name'], ''),
      duration: asNullableInt(rec['duration']) ?? 0,
      color: asStringOrDefault(rec['color'], 'blue'),
    };
  });
  return {
    totalDuration: asNullableInt(obj['totalDuration']) ?? 0,
    sessionCount: asNullableInt(obj['sessionCount']) ?? 0,
    breakdown,
  };
}

export function parsePomodoroSettings(raw: unknown): PomodoroSettings {
  const obj = expectRecord(raw, 'PomodoroSettings');
  return {
    focusMinutes: asNullableInt(obj['focus_minutes']) ?? 25,
    shortBreakMinutes: asNullableInt(obj['short_break_minutes']) ?? 5,
    longBreakMinutes: asNullableInt(obj['long_break_minutes']) ?? 15,
    sessionsUntilLongBreak:
      asNullableInt(obj['sessions_until_long_break']) ?? 4,
    autoStartBreaks: asBooleanOrDefault(obj['auto_start_breaks'], false),
    autoStartFocus: asBooleanOrDefault(obj['auto_start_focus'], false),
  };
}

function parsePomodoroPhase(raw: unknown): PomodoroPhase {
  if (raw === 'focus' || raw === 'shortBreak' || raw === 'longBreak') {
    return raw;
  }
  return 'idle';
}

export function parsePomodoroState(raw: unknown): PomodoroState {
  const obj = expectRecord(raw, 'PomodoroState');
  const deadline = parseTimestamp(asNullableString(obj['deadline']));
  const runs: PomodoroRun[] = [];
  if (Array.isArray(obj['runs'])) {
    for (const item of obj['runs']) {
      if (!isRecord(item)) continue;
      const start = parseTimestamp(asNullableString(item['start']));
      if (start === null) continue;
      const end = parseTimestamp(asNullableString(item['end']));
      runs.push({ startMs: start.getTime(), endMs: end?.getTime() ?? null });
    }
  } else {
    const legacyStart = parseTimestamp(asNullableString(obj['startedAt']));
    if (legacyStart !== null) {
      const legacyPaused = parseTimestamp(asNullableString(obj['pausedAt']));
      runs.push({
        startMs: legacyStart.getTime(),
        endMs: legacyPaused?.getTime() ?? null,
      });
    }
  }
  return {
    phase: parsePomodoroPhase(obj['phase']),
    deadlineMs: deadline?.getTime() ?? null,
    remainingMs: asNullableInt(obj['remainingMs']) ?? 0,
    completedFocus: asNullableInt(obj['completedFocus']) ?? 0,
    userId: asNullableString(obj['userId']),
    wsId: asNullableString(obj['wsId']),
    sessionId: asNullableString(obj['sessionId']),
    taskId: asNullableString(obj['taskId']),
    taskName: asNullableString(obj['taskName']),
    title: asNullableString(obj['title']),
    runs,
  };
}

function parseApprovalStatus(raw: unknown): ApprovalStatus {
  const normalized = typeof raw === 'string' ? raw.toLowerCase() : '';
  if (normalized === 'approved') return 'approved';
  if (normalized === 'rejected') return 'rejected';
  if (normalized === 'needs_info') return 'needs_info';
  return 'pending';
}

function nestedDisplayName(value: unknown): string | null {
  if (!isRecord(value)) return null;
  const name = asNullableString(value['display_name']);
  return name !== null && name.trim().length > 0 ? name.trim() : null;
}

function nestedAvatarUrl(value: unknown): string | null {
  if (!isRecord(value)) return null;
  const url = asNullableString(value['avatar_url']);
  return url !== null && url.trim().length > 0 ? url.trim() : null;
}

export function parseTimeTrackingRequest(raw: unknown): TimeTrackingRequest {
  const obj = expectRecord(raw, 'TimeTrackingRequest');
  const rawImages = Array.isArray(obj['images'])
    ? obj['images'].filter((v): v is string => typeof v === 'string')
    : [];
  return {
    id: asRequiredString(obj['id'], 'request.id'),
    workspaceId: asNullableString(obj['ws_id']),
    userId: asNullableString(obj['user_id']),
    taskId: asNullableString(obj['task_id']),
    categoryId: asNullableString(obj['category_id']),
    title: asNullableString(obj['title']),
    description: asNullableString(obj['description']),
    userDisplayName: nestedDisplayName(obj['user']),
    userAvatarUrl: nestedAvatarUrl(obj['user']),
    startTime: asNullableString(obj['start_time']),
    endTime: asNullableString(obj['end_time']),
    images: rawImages,
    approvalStatus: parseApprovalStatus(obj['approval_status']),
    approvedBy: asNullableString(obj['approved_by']),
    approvedByName: nestedDisplayName(obj['approved_by_user']),
    approvedAt: asNullableString(obj['approved_at']),
    rejectedBy: asNullableString(obj['rejected_by']),
    rejectedByName: nestedDisplayName(obj['rejected_by_user']),
    rejectedAt: asNullableString(obj['rejected_at']),
    needsInfoRequestedByName: nestedDisplayName(
      obj['needs_info_requested_by_user']
    ),
    rejectionReason: asNullableString(obj['rejection_reason']),
    needsInfoReason: asNullableString(obj['needs_info_reason']),
    createdAt: asNullableString(obj['created_at']),
    updatedAt: asNullableString(obj['updated_at']),
  };
}
