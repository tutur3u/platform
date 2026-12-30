import type {
  HabitAggregationStrategy,
  HabitComposerConfig,
  HabitComposerMode,
  HabitEntryValue,
  HabitExerciseBlock,
  HabitFieldSchema,
  HabitFieldType,
  HabitTargetOperator,
  HabitTargetPeriod,
  HabitTemplateCategory,
  HabitTrackingMode,
  HabitUseCase,
} from '../../logic/habits';
import type { HabitEntryItem } from './types';

export interface HabitTemplateDefinition {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly color: string;
  readonly icon: string;
  readonly trackingMode: HabitTrackingMode;
  readonly targetPeriod: HabitTargetPeriod;
  readonly targetOperator: HabitTargetOperator;
  readonly targetValue: number;
  readonly primaryMetricKey: string;
  readonly aggregationStrategy: HabitAggregationStrategy;
  readonly quickAddValues: readonly number[];
  readonly inputSchema: readonly HabitFieldSchema[];
  readonly freezeAllowance: number;
  readonly recoveryWindowPeriods: number;
  readonly useCase: HabitUseCase;
  readonly templateCategory: HabitTemplateCategory;
  readonly composerMode: HabitComposerMode;
  readonly composerConfig: HabitComposerConfig;
}

export type HabitFieldSchemaWithExtras = HabitFieldSchema & {
  readonly [unknownKey: string]: unknown;
};

export interface HabitFieldDraft {
  readonly id: string;
  readonly originalKey: string | null;
  readonly originalType: HabitFieldType | null;
  readonly label: string;
  readonly key: string;
  readonly type: HabitFieldType;
  readonly unit: string;
  readonly originalUnit?: string;
  readonly required: boolean;
  readonly optionsText: string;
  readonly manualKey: boolean;
  /** Entries store an option's value, which its label does not always show. */
  readonly originalOptions?: HabitFieldSchema['options'];
  /** Preserved unknown properties that the custom field editor does not render. */
  readonly unknownFields?: Readonly<Record<string, unknown>>;
}

export interface HabitCustomFieldsSavePayload {
  readonly primaryMetricKey: string;
  readonly inputSchema: readonly HabitFieldSchemaWithExtras[];
  /** Preserved unknown properties from the enclosing tracker record. */
  readonly preservedFields?: Readonly<Record<string, unknown>>;
}

export interface HabitPeriodMetricDisplay {
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly total: number;
  readonly entryCount: number;
  readonly success: boolean;
  readonly usedFreeze?: boolean;
  readonly usedRepair?: boolean;
}

export interface HabitMemberSummaryDisplay {
  readonly userId: string;
  readonly memberLabel: string;
  readonly currentPeriodTotal: number;
  readonly currentStreak: number;
  /**
   * When false, the member has not opted into sharing habit progress and MUST
   * be excluded completely from team/member cards.
   */
  readonly sharesHabits?: boolean;
}

export interface HabitTeamSummaryDisplay {
  readonly activeMembers: number;
  readonly topStreak: number;
  readonly totalEntries: number;
}

export interface HabitEntryDetailItem extends HabitEntryItem {
  readonly memberLabel?: string | null;
  readonly values?: Readonly<Record<string, HabitEntryValue>>;
  readonly exerciseBlocks?: readonly HabitExerciseBlock[];
  readonly unknownFields?: Readonly<Record<string, unknown>>;
}

export interface HabitExerciseBlockDraft {
  readonly id: string;
  readonly exerciseName: string;
  readonly setsText: string;
  readonly repsText: string;
  readonly weightText: string;
  readonly unit: string;
  /** Preserved block note (not edited in Flutter's block card, kept on save). */
  readonly notes: string | null;
  /** Preserved unknown properties from an existing exercise block. */
  readonly unknownFields?: Readonly<Record<string, unknown>>;
}

export type HabitExerciseBlockWithExtras = HabitExerciseBlock & {
  readonly [unknownKey: string]: unknown;
};

export interface HabitWorkoutBlocksSavePayload {
  readonly entryDate: string;
  readonly exerciseBlocks: readonly HabitExerciseBlockWithExtras[];
  readonly values: Readonly<Record<string, unknown>>;
  readonly note: string | null;
  readonly tags: readonly string[];
  /** Preserved unknown properties from an existing entry record. */
  readonly preservedFields?: Readonly<Record<string, unknown>>;
}
