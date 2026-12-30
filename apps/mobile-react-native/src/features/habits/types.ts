import type {
  HabitComposerConfig,
  HabitFieldSchema,
  HabitTemplateCategory,
  HabitUseCase,
} from '../../logic/habits';

export type {
  HabitComposerConfig,
  HabitFieldSchema,
  HabitTemplateCategory,
  HabitUseCase,
};

export type HabitComposerMode =
  | 'quick_check'
  | 'quick_increment'
  | 'measurement'
  | 'workout_session'
  | 'advanced_custom';

export type HabitTrackingMode = 'daily_summary' | 'event_log';
export type HabitAggregation = 'sum' | 'max' | 'count_entries' | 'boolean_any';
export type HabitTargetPeriod = 'daily' | 'weekly';
export type HabitTargetOperator = 'gte' | 'eq';
export type HabitDetailTab = 'overview' | 'entries' | 'leaderboard';
export type HabitStreakActionType = 'repair' | 'freeze';

export interface HabitStreakActionPayload {
  actionType: HabitStreakActionType;
  periodStart: string;
}

export interface HabitEntryItem {
  id: string;
  dateLabel: string;
  valueLabel: string;
  note?: string | null;
  tags?: readonly string[];
  syncPending?: boolean;
  /** Whose entry it is, where that is not the person themselves. */
  memberName?: string | null;
  /** Another member's entry, which only they can change. */
  readOnly?: boolean;
}

export interface HabitLeaderboardEntry {
  id: string;
  rank: number;
  memberName: string;
  /** Null where they are for another day or week than the person's. */
  streakLabel: string | null;
  valueLabel: string | null;
}

export interface HabitTrackerDetail {
  id: string;
  name: string;
  description?: string | null;
  /** Null where the streak is not up to date for the person's day. */
  currentStreakLabel: string | null;
  bestStreakLabel: string;
  consistencyLabel: string;
  todayProgressLabel: string;
  targetMet: boolean;
  canRepairStreak?: boolean;
  canUseFreeze?: boolean;
  recoveryPeriodStart?: string | null;
  entries: readonly HabitEntryItem[];
  leaderboard: readonly HabitLeaderboardEntry[];
}

export interface HabitFormInitialValues {
  id?: string;
  name: string;
  description: string;
  color?: string;
  icon?: string;
  composerMode: HabitComposerMode;
  trackingMode: HabitTrackingMode;
  aggregation: HabitAggregation;
  targetPeriod: HabitTargetPeriod;
  targetOperator: HabitTargetOperator;
  targetValue: string;
  primaryMetricKey?: string;
  inputSchema?: readonly HabitFieldSchema[];
  composerConfig?: HabitComposerConfig;
  useCase?: HabitUseCase;
  templateCategory?: HabitTemplateCategory;
  startDate: string | null;
  quickAddValues: string;
  freezeAllowance: string;
  recoveryWindow: string;
  isActive: boolean;
}

export interface HabitFormSavePayload {
  id?: string;
  name: string;
  description: string | null;
  color: string;
  icon: string;
  composerMode: HabitComposerMode;
  trackingMode: HabitTrackingMode;
  aggregation: HabitAggregation;
  targetPeriod: HabitTargetPeriod;
  targetOperator: HabitTargetOperator;
  targetValue: number;
  primaryMetricKey: string;
  inputSchema: readonly HabitFieldSchema[];
  composerConfig: HabitComposerConfig;
  useCase: HabitUseCase;
  templateCategory: HabitTemplateCategory;
  startDate: string | null;
  quickAddValues: readonly number[];
  freezeAllowance: number | null;
  recoveryWindow: number | null;
  isActive: boolean;
}
