// Matches apps/mobile/lib/data/models/habit_tracker.dart

import { readPlan } from '@tuturuuu/habits-core';
import {
  asBooleanOrDefault,
  asNullableInt,
  asNullableNumber,
  asNullableString,
  asRequiredString,
  asStringOrDefault,
  expectRecord,
  isRecord,
} from '../shared/json';
import type {
  HabitAggregationStrategy,
  HabitCardSummary,
  HabitComposerConfig,
  HabitComposerMode,
  HabitDetailResponse,
  HabitEntry,
  HabitEntryKind,
  HabitEntryValue,
  HabitExerciseBlock,
  HabitFieldOption,
  HabitFieldSchema,
  HabitFieldType,
  HabitLeaderboardRow,
  HabitListResponse,
  HabitMember,
  HabitMemberSummary,
  HabitPeriodMetric,
  HabitProgressVariant,
  HabitRecoveryWindowState,
  HabitScope,
  HabitStreakActionType,
  HabitStreakSummary,
  HabitTargetOperator,
  HabitTargetPeriod,
  HabitTeamSummary,
  HabitTemplateCategory,
  HabitTracker,
  HabitTrackingMode,
  HabitUseCase,
} from './types';

function parseTrackingMode(v: unknown): HabitTrackingMode {
  return v === 'daily_summary' ? 'daily_summary' : 'event_log';
}
function parseTargetPeriod(v: unknown): HabitTargetPeriod {
  return v === 'weekly' ? 'weekly' : 'daily';
}
function parseTargetOperator(v: unknown): HabitTargetOperator {
  return v === 'eq' ? 'eq' : 'gte';
}
function parseAggregationStrategy(v: unknown): HabitAggregationStrategy {
  if (v === 'max' || v === 'count_entries' || v === 'boolean_any') return v;
  return 'sum';
}
function parseFieldType(v: unknown): HabitFieldType {
  if (v === 'boolean' || v === 'duration' || v === 'text' || v === 'select')
    return v;
  return 'number';
}
function parseEntryKind(v: unknown): HabitEntryKind {
  return v === 'daily_summary' ? 'daily_summary' : 'event_log';
}
function parseStreakActionType(v: unknown): HabitStreakActionType {
  return v === 'repair' ? 'repair' : 'freeze';
}
export function parseHabitScope(v: unknown): HabitScope {
  if (v === 'team' || v === 'member') return v;
  return 'self';
}
function parseUseCase(v: unknown): HabitUseCase {
  if (
    v === 'body_weight' ||
    v === 'counter' ||
    v === 'measurement' ||
    v === 'workout_session' ||
    v === 'wellness_check'
  ) {
    return v;
  }
  return 'generic';
}
function parseTemplateCategory(v: unknown): HabitTemplateCategory {
  if (
    v === 'strength' ||
    v === 'health' ||
    v === 'recovery' ||
    v === 'discipline'
  ) {
    return v;
  }
  return 'custom';
}
function parseComposerMode(v: unknown): HabitComposerMode {
  if (
    v === 'quick_check' ||
    v === 'quick_increment' ||
    v === 'measurement' ||
    v === 'workout_session'
  ) {
    return v;
  }
  return 'advanced_custom';
}
function parseProgressVariant(v: unknown): HabitProgressVariant {
  if (v === 'bar' || v === 'check') return v;
  return 'ring';
}

function parseExerciseBlocks(raw: unknown): HabitExerciseBlock[] {
  if (!Array.isArray(raw)) return [];
  const blocks: HabitExerciseBlock[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const exerciseName = asStringOrDefault(item['exercise_name'], '').trim();
    if (exerciseName.length === 0) continue;
    blocks.push({
      exerciseName,
      sets: asNullableInt(item['sets']) ?? 0,
      reps: asNullableInt(item['reps']) ?? 0,
      weight: asNullableNumber(item['weight']),
      unit: asNullableString(item['unit'])?.trim() ?? null,
      notes: asNullableString(item['notes'])?.trim() ?? null,
    });
  }
  return blocks;
}

function parseEntryValues(raw: unknown): Record<string, HabitEntryValue> {
  if (!isRecord(raw)) return {};
  const result: Record<string, HabitEntryValue> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (key.trim().length === 0) continue;
    if (
      val === null ||
      typeof val === 'boolean' ||
      typeof val === 'number' ||
      typeof val === 'string'
    ) {
      result[key] = val;
      continue;
    }
    const blocks = parseExerciseBlocks(val);
    if (blocks.length > 0) {
      result[key] = blocks;
    }
  }
  return result;
}

function parseFieldSchema(raw: unknown): HabitFieldSchema {
  const obj = expectRecord(raw, 'HabitFieldSchema');
  const rawOptions = Array.isArray(obj['options']) ? obj['options'] : [];
  const options: HabitFieldOption[] = [];
  for (const item of rawOptions) {
    if (!isRecord(item)) continue;
    const label = asStringOrDefault(item['label'], '').trim();
    const value = asStringOrDefault(item['value'], '').trim();
    if (label.length > 0 && value.length > 0) {
      options.push({ label, value });
    }
  }
  return {
    key: asStringOrDefault(obj['key'], '').trim(),
    label: asStringOrDefault(obj['label'], '').trim(),
    type: parseFieldType(obj['type']),
    unit: asNullableString(obj['unit'])?.trim() ?? null,
    required: asBooleanOrDefault(obj['required'], false),
    options,
  };
}

function parseComposerConfig(raw: unknown): HabitComposerConfig {
  const obj = isRecord(raw) ? raw : {};
  const strList = (v: unknown): string[] =>
    Array.isArray(v)
      ? v
          .filter((x): x is string => typeof x === 'string')
          .map((x) => x.trim())
          .filter((x) => x.length > 0)
      : [];
  const numList = (v: unknown): number[] =>
    Array.isArray(v)
      ? v.filter(
          (x): x is number => typeof x === 'number' && Number.isFinite(x)
        )
      : [];

  return {
    unit: asNullableString(obj['unit'])?.trim() ?? null,
    supportedUnits: strList(obj['supported_units']),
    suggestedIncrements: numList(obj['suggested_increments']),
    progressVariant: parseProgressVariant(obj['progress_variant']),
    suggestedExercises: strList(obj['suggested_exercises']),
    defaultSets: asNullableInt(obj['default_sets']),
    defaultReps: asNullableInt(obj['default_reps']),
    defaultWeightUnit:
      asNullableString(obj['default_weight_unit'])?.trim() ?? null,
  };
}

export function parseHabitTracker(raw: unknown): HabitTracker {
  const obj = expectRecord(raw, 'HabitTracker');
  const rawSchema = Array.isArray(obj['input_schema'])
    ? obj['input_schema']
    : [];
  const rawQuick = Array.isArray(obj['quick_add_values'])
    ? obj['quick_add_values']
    : [];
  return {
    id: asRequiredString(obj['id'], 'habit.id'),
    wsId: asRequiredString(obj['ws_id'], 'habit.ws_id'),
    name: asStringOrDefault(obj['name'], ''),
    description: asNullableString(obj['description'])?.trim() ?? null,
    color: asStringOrDefault(obj['color'], 'BLUE').toUpperCase(),
    icon: asStringOrDefault(obj['icon'], 'Repeat').trim(),
    trackingMode: parseTrackingMode(obj['tracking_mode']),
    targetPeriod: parseTargetPeriod(obj['target_period']),
    targetOperator: parseTargetOperator(obj['target_operator']),
    targetValue: asNullableNumber(obj['target_value']) ?? 0,
    primaryMetricKey: asStringOrDefault(
      obj['primary_metric_key'],
      'value'
    ).trim(),
    aggregationStrategy: parseAggregationStrategy(obj['aggregation_strategy']),
    inputSchema: rawSchema.filter(isRecord).map(parseFieldSchema),
    quickAddValues: rawQuick.filter(
      (v): v is number => typeof v === 'number' && Number.isFinite(v)
    ),
    freezeAllowance: asNullableInt(obj['freeze_allowance']) ?? 0,
    recoveryWindowPeriods: asNullableInt(obj['recovery_window_periods']) ?? 0,
    useCase: parseUseCase(obj['use_case']),
    templateCategory: parseTemplateCategory(obj['template_category']),
    composerMode: parseComposerMode(obj['composer_mode']),
    composerConfig: parseComposerConfig(obj['composer_config']),
    startDate: asStringOrDefault(obj['start_date'], '').trim(),
    createdBy: asNullableString(obj['created_by']),
    isActive: asBooleanOrDefault(obj['is_active'], true),
    archivedAt: asNullableString(obj['archived_at']),
    createdAt: asStringOrDefault(obj['created_at'], ''),
    updatedAt: asStringOrDefault(obj['updated_at'], ''),
    ...(isRecord(obj['plan_history']) && {
      plan: {
        ...readPlan(asNullableNumber(obj['target_value']) ?? 0, obj),
        exact: obj['target_operator'] === 'eq',
      },
    }),
  };
}

export function parseHabitMember(raw: unknown): HabitMember {
  const obj = isRecord(raw) ? raw : {};
  return {
    userId: asStringOrDefault(obj['user_id'], '').trim(),
    workspaceUserId: asNullableString(obj['workspace_user_id'])?.trim() ?? null,
    displayName: asStringOrDefault(obj['display_name'], '').trim(),
    email: asNullableString(obj['email'])?.trim() ?? null,
    avatarUrl: asNullableString(obj['avatar_url'])?.trim() ?? null,
  };
}

export function parseHabitStreakSummary(raw: unknown): HabitStreakSummary {
  const obj = isRecord(raw) ? raw : {};
  const rwObj = isRecord(obj['recovery_window']) ? obj['recovery_window'] : {};
  const recoveryWindow: HabitRecoveryWindowState = {
    eligible: asBooleanOrDefault(rwObj['eligible'], false),
    periodStart: asNullableString(rwObj['period_start'])?.trim() ?? null,
    periodEnd: asNullableString(rwObj['period_end'])?.trim() ?? null,
    expiresOn: asNullableString(rwObj['expires_on'])?.trim() ?? null,
    action:
      rwObj['action'] !== undefined && rwObj['action'] !== null
        ? parseStreakActionType(rwObj['action'])
        : null,
  };
  return {
    currentStreak: asNullableInt(obj['current_streak']) ?? 0,
    bestStreak: asNullableInt(obj['best_streak']) ?? 0,
    lastSuccessDate: asNullableString(obj['last_success_date'])?.trim() ?? null,
    freezeCount: asNullableInt(obj['freeze_count']) ?? 0,
    freezesUsed: asNullableInt(obj['freezes_used']) ?? 0,
    perfectWeekCount: asNullableInt(obj['perfect_week_count']) ?? 0,
    consistencyRate: asNullableNumber(obj['consistency_rate']) ?? 0,
    recoveryWindow,
  };
}

export function parseHabitMemberSummary(raw: unknown): HabitMemberSummary {
  const obj = expectRecord(raw, 'HabitMemberSummary');
  return {
    member: parseHabitMember(obj['member']),
    total: asNullableNumber(obj['total']) ?? 0,
    entryCount: asNullableInt(obj['entry_count']) ?? 0,
    currentPeriodTotal: asNullableNumber(obj['current_period_total']) ?? 0,
    latestValue: asNullableNumber(obj['latest_value']),
    latestEntryId: asNullableString(obj['latest_entry_id'])?.trim() ?? null,
    latestEntryDate: asNullableString(obj['latest_entry_date'])?.trim() ?? null,
    latestOccurredAt: asNullableString(obj['latest_occurred_at']),
    latestValues:
      obj['latest_values'] !== undefined && obj['latest_values'] !== null
        ? parseEntryValues(obj['latest_values'])
        : null,
    streak: parseHabitStreakSummary(obj['streak']),
  };
}

export function parseHabitTeamSummary(raw: unknown): HabitTeamSummary {
  const obj = expectRecord(raw, 'HabitTeamSummary');
  return {
    activeMembers: asNullableInt(obj['active_members']) ?? 0,
    totalEntries: asNullableInt(obj['total_entries']) ?? 0,
    totalValue: asNullableNumber(obj['total_value']) ?? 0,
    averageConsistencyRate:
      asNullableNumber(obj['average_consistency_rate']) ?? 0,
    topStreak: asNullableInt(obj['top_streak']) ?? 0,
  };
}

export function parseHabitLeaderboardRow(raw: unknown): HabitLeaderboardRow {
  const obj = expectRecord(raw, 'HabitLeaderboardRow');
  return {
    member: parseHabitMember(obj['member']),
    currentStreak: asNullableInt(obj['current_streak']) ?? 0,
    bestStreak: asNullableInt(obj['best_streak']) ?? 0,
    consistencyRate: asNullableNumber(obj['consistency_rate']) ?? 0,
    currentPeriodTotal: asNullableNumber(obj['current_period_total']) ?? 0,
  };
}

export function parseHabitPeriodMetric(raw: unknown): HabitPeriodMetric {
  const obj = expectRecord(raw, 'HabitPeriodMetric');
  return {
    periodStart: asStringOrDefault(obj['period_start'], '').trim(),
    periodEnd: asStringOrDefault(obj['period_end'], '').trim(),
    total: asNullableNumber(obj['total']) ?? 0,
    success: asBooleanOrDefault(obj['success'], false),
    usedFreeze: asBooleanOrDefault(obj['used_freeze'], false),
    usedRepair: asBooleanOrDefault(obj['used_repair'], false),
    entryCount: asNullableInt(obj['entry_count']) ?? 0,
  };
}

export function parseHabitEntry(raw: unknown): HabitEntry {
  const obj = expectRecord(raw, 'HabitEntry');
  const rawTags = Array.isArray(obj['tags']) ? obj['tags'] : [];
  return {
    id: asRequiredString(obj['id'], 'entry.id'),
    wsId: asRequiredString(obj['ws_id'], 'entry.ws_id'),
    trackerId: asRequiredString(obj['tracker_id'], 'entry.tracker_id'),
    userId: asRequiredString(obj['user_id'], 'entry.user_id'),
    entryKind: parseEntryKind(obj['entry_kind']),
    entryDate: asStringOrDefault(obj['entry_date'], '').trim(),
    occurredAt: asNullableString(obj['occurred_at']),
    values: parseEntryValues(obj['values']),
    primaryValue: asNullableNumber(obj['primary_value']),
    note: asNullableString(obj['note'])?.trim() ?? null,
    tags: rawTags
      .filter((v): v is string => typeof v === 'string')
      .map((v) => v.trim())
      .filter((v) => v.length > 0),
    createdBy: asNullableString(obj['created_by'])?.trim() ?? null,
    createdAt: asStringOrDefault(obj['created_at'], ''),
    updatedAt: asStringOrDefault(obj['updated_at'], ''),
    member: isRecord(obj['member']) ? parseHabitMember(obj['member']) : null,
  };
}

export function parseHabitCardSummary(raw: unknown): HabitCardSummary {
  const obj = expectRecord(raw, 'HabitCardSummary');
  const rawLeaderboard = Array.isArray(obj['leaderboard'])
    ? obj['leaderboard']
    : [];
  return {
    tracker: parseHabitTracker(obj['tracker']),
    currentMember: isRecord(obj['current_member'])
      ? parseHabitMemberSummary(obj['current_member'])
      : null,
    team: isRecord(obj['team']) ? parseHabitTeamSummary(obj['team']) : null,
    leaderboard: rawLeaderboard.filter(isRecord).map(parseHabitLeaderboardRow),
  };
}

export function parseHabitListResponse(raw: unknown): HabitListResponse {
  const obj = expectRecord(raw, 'HabitListResponse');
  const rawTrackers = Array.isArray(obj['trackers']) ? obj['trackers'] : [];
  const rawMembers = Array.isArray(obj['members']) ? obj['members'] : [];
  return {
    trackers: rawTrackers.filter(isRecord).map(parseHabitCardSummary),
    members: rawMembers.filter(isRecord).map(parseHabitMember),
    scope: parseHabitScope(obj['scope']),
    scopeUserId:
      asNullableString(obj['scopeUserId'])?.trim() ??
      asNullableString(obj['scope_user_id'])?.trim() ??
      null,
    viewerUserId:
      asNullableString(obj['viewerUserId'])?.trim() ??
      asStringOrDefault(obj['viewer_user_id'], '').trim(),
  };
}

export function parseHabitDetailResponse(raw: unknown): HabitDetailResponse {
  const obj = expectRecord(raw, 'HabitDetailResponse');
  const rawEntries = Array.isArray(obj['entries']) ? obj['entries'] : [];
  const rawMembers = Array.isArray(obj['member_summaries'])
    ? obj['member_summaries']
    : [];
  const rawLeaderboard = Array.isArray(obj['leaderboard'])
    ? obj['leaderboard']
    : [];
  const rawMetrics = Array.isArray(obj['current_period_metrics'])
    ? obj['current_period_metrics']
    : [];
  return {
    tracker: parseHabitTracker(obj['tracker']),
    entries: rawEntries.filter(isRecord).map(parseHabitEntry),
    currentMember: isRecord(obj['current_member'])
      ? parseHabitMemberSummary(obj['current_member'])
      : null,
    team: isRecord(obj['team']) ? parseHabitTeamSummary(obj['team']) : null,
    memberSummaries: rawMembers.filter(isRecord).map(parseHabitMemberSummary),
    leaderboard: rawLeaderboard.filter(isRecord).map(parseHabitLeaderboardRow),
    currentPeriodMetrics: rawMetrics
      .filter(isRecord)
      .map(parseHabitPeriodMetric),
  };
}
