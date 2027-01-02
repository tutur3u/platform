// Matches apps/mobile/lib/data/models/habit_tracker.dart

import type { PlannedHabit } from '@tuturuuu/habits-core';

export type HabitTrackingMode = 'event_log' | 'daily_summary';

export type HabitTargetPeriod = 'daily' | 'weekly';

export type HabitTargetOperator = 'gte' | 'eq';

export type HabitAggregationStrategy =
  | 'sum'
  | 'max'
  | 'count_entries'
  | 'boolean_any';

export type HabitFieldType =
  | 'boolean'
  | 'number'
  | 'duration'
  | 'text'
  | 'select';

export type HabitEntryKind = 'event_log' | 'daily_summary';

export type HabitStreakActionType = 'freeze' | 'repair';

export type HabitScope = 'self' | 'team' | 'member';

export type HabitUseCase =
  | 'generic'
  | 'body_weight'
  | 'counter'
  | 'measurement'
  | 'workout_session'
  | 'wellness_check';

export type HabitTemplateCategory =
  | 'strength'
  | 'health'
  | 'recovery'
  | 'discipline'
  | 'custom';

export type HabitComposerMode =
  | 'quick_check'
  | 'quick_increment'
  | 'measurement'
  | 'workout_session'
  | 'advanced_custom';

export type HabitProgressVariant = 'ring' | 'bar' | 'check';

export interface HabitFieldOption {
  readonly label: string;
  readonly value: string;
}

export interface HabitFieldSchema {
  readonly key: string;
  readonly label: string;
  readonly type: HabitFieldType;
  readonly unit: string | null;
  readonly required: boolean;
  readonly options: readonly HabitFieldOption[];
}

export interface HabitComposerConfig {
  readonly unit: string | null;
  readonly supportedUnits: readonly string[];
  readonly suggestedIncrements: readonly number[];
  readonly progressVariant: HabitProgressVariant;
  readonly suggestedExercises: readonly string[];
  readonly defaultSets: number | null;
  readonly defaultReps: number | null;
  readonly defaultWeightUnit: string | null;
}

export interface HabitExerciseBlock {
  readonly exerciseName: string;
  readonly sets: number;
  readonly reps: number;
  readonly weight: number | null;
  readonly unit: string | null;
  readonly notes: string | null;
}

export type HabitEntryValue =
  | boolean
  | number
  | string
  | null
  | readonly HabitExerciseBlock[];

export interface HabitTracker {
  readonly id: string;
  readonly wsId: string;
  readonly name: string;
  readonly description: string | null;
  readonly color: string;
  readonly icon: string;
  readonly trackingMode: HabitTrackingMode;
  readonly targetPeriod: HabitTargetPeriod;
  readonly targetOperator: HabitTargetOperator;
  readonly targetValue: number;
  readonly primaryMetricKey: string;
  readonly aggregationStrategy: HabitAggregationStrategy;
  readonly inputSchema: readonly HabitFieldSchema[];
  readonly quickAddValues: readonly number[];
  readonly freezeAllowance: number;
  readonly recoveryWindowPeriods: number;
  readonly useCase: HabitUseCase;
  readonly templateCategory: HabitTemplateCategory;
  readonly composerMode: HabitComposerMode;
  readonly composerConfig: HabitComposerConfig;
  readonly startDate: string;
  readonly createdBy: string | null;
  readonly isActive: boolean;
  readonly archivedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  /**
   * Days off, the weekly goal and earlier goals. Missing where the server does
   * not keep them.
   */
  readonly plan?: PlannedHabit;
}

export interface HabitMember {
  readonly userId: string;
  readonly workspaceUserId: string | null;
  readonly displayName: string;
  readonly email: string | null;
  readonly avatarUrl: string | null;
}

export interface HabitRecoveryWindowState {
  readonly eligible: boolean;
  readonly periodStart: string | null;
  readonly periodEnd: string | null;
  readonly expiresOn: string | null;
  readonly action: HabitStreakActionType | null;
}

export interface HabitStreakSummary {
  readonly currentStreak: number;
  readonly bestStreak: number;
  readonly lastSuccessDate: string | null;
  readonly freezeCount: number;
  readonly freezesUsed: number;
  readonly perfectWeekCount: number;
  readonly consistencyRate: number;
  readonly recoveryWindow: HabitRecoveryWindowState;
}

export interface HabitMemberSummary {
  readonly member: HabitMember;
  readonly total: number;
  readonly entryCount: number;
  readonly currentPeriodTotal: number;
  readonly latestValue: number | null;
  readonly latestEntryId: string | null;
  readonly latestEntryDate: string | null;
  readonly latestOccurredAt: string | null;
  readonly latestValues: Readonly<Record<string, HabitEntryValue>> | null;
  readonly streak: HabitStreakSummary;
}

export interface HabitTeamSummary {
  readonly activeMembers: number;
  readonly totalEntries: number;
  readonly totalValue: number;
  readonly averageConsistencyRate: number;
  readonly topStreak: number;
}

export interface HabitLeaderboardRow {
  readonly member: HabitMember;
  readonly currentStreak: number;
  readonly bestStreak: number;
  readonly consistencyRate: number;
  readonly currentPeriodTotal: number;
}

export interface HabitPeriodMetric {
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly total: number;
  readonly success: boolean;
  readonly usedFreeze: boolean;
  readonly usedRepair: boolean;
  readonly entryCount: number;
}

export interface HabitEntry {
  readonly id: string;
  readonly wsId: string;
  readonly trackerId: string;
  readonly userId: string;
  readonly entryKind: HabitEntryKind;
  readonly entryDate: string;
  readonly occurredAt: string | null;
  readonly values: Readonly<Record<string, HabitEntryValue>>;
  readonly primaryValue: number | null;
  readonly note: string | null;
  readonly tags: readonly string[];
  readonly createdBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly member: HabitMember | null;
}

export interface HabitStreakAction {
  readonly actionType: HabitStreakActionType;
  readonly periodStart: string;
  readonly note: string | null;
  readonly userId: string | null;
}

export interface HabitCardSummary {
  readonly tracker: HabitTracker;
  readonly currentMember: HabitMemberSummary | null;
  readonly team: HabitTeamSummary | null;
  readonly leaderboard: readonly HabitLeaderboardRow[];
}

export interface HabitListResponse {
  readonly trackers: readonly HabitCardSummary[];
  readonly members: readonly HabitMember[];
  readonly scope: HabitScope;
  readonly scopeUserId: string | null;
  readonly viewerUserId: string;
}

export interface HabitDetailResponse {
  readonly tracker: HabitTracker;
  readonly entries: readonly HabitEntry[];
  readonly currentMember: HabitMemberSummary | null;
  readonly team: HabitTeamSummary | null;
  readonly memberSummaries: readonly HabitMemberSummary[];
  readonly leaderboard: readonly HabitLeaderboardRow[];
  readonly currentPeriodMetrics: readonly HabitPeriodMetric[];
}
