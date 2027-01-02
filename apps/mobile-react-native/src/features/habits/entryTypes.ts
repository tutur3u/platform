import type { ReactNode } from 'react';
import type { Locale } from '../../l10n';
import type {
  HabitComposerMode,
  HabitEntryValue,
  HabitTracker,
} from '../../logic/habits';
import type { ScreenStatus } from '../../ui';

export type HabitNonWorkoutComposerMode = Exclude<
  HabitComposerMode,
  'workout_session'
>;

export interface HabitNumericFieldBounds {
  /** Inclusive lower bound (defaults to 0 when omitted). */
  readonly min?: number;
  /** When true, value must be strictly greater than `min`. */
  readonly minExclusive?: boolean;
  /** Inclusive upper bound (defaults to MAX_HABIT_ENTRY_NUMBER). */
  readonly max?: number;
}

export interface HabitEntryExistingRecord {
  readonly id: string;
  readonly entryDate: string;
  readonly occurredAt?: string | null;
  readonly values: Readonly<Record<string, HabitEntryValue>>;
  readonly note?: string | null;
  readonly tags?: readonly string[];
  /** Preserved unknown top-level fields from an existing entry record. */
  readonly unknownFields?: Readonly<Record<string, unknown>>;
}

export type HabitEntryDroppedReason =
  | 'removed_from_schema'
  | 'invalid_select_option';

export interface HabitEntryDroppedField {
  readonly key: string;
  readonly label: string;
  readonly reason: HabitEntryDroppedReason;
}

export interface HabitEntrySavePayload {
  /** Present when updating an existing entry; omitted when creating a new entry. */
  readonly entryId?: string;
  readonly entryDate: string;
  readonly values: Readonly<Record<string, HabitEntryValue>>;
  readonly note: string | null;
  readonly tags: readonly string[];
  /** Field keys from an edited entry that the server's sanitizeEntryValues will drop. */
  readonly serverDroppedKeys: readonly string[];
  /** Preserved unknown top-level properties from an existing entry record. */
  readonly preservedFields?: Readonly<Record<string, unknown>>;
}

export interface HabitEntryDeleteTarget {
  readonly entryId: string;
  readonly habitName: string;
  readonly entryDate: string;
  readonly valueLabel: string;
}

export interface HabitEntryDraft {
  readonly entryDate: string;
  readonly checkValue: boolean;
  readonly fieldTexts: Readonly<Record<string, string>>;
  readonly booleanFields: Readonly<Record<string, boolean>>;
  readonly selectFields: Readonly<Record<string, string | null>>;
  readonly note: string;
  readonly tagsText: string;
}

export interface HabitEntryFieldErrors {
  readonly entryDate?: string;
  readonly fields: Readonly<Record<string, string>>;
  readonly note?: string;
  readonly tags?: string;
}

export interface HabitEntrySheetProps {
  /** Account and workspace scope key; changing it resets drafts, dialogs, and errors. */
  scopeKey: string;
  /** Tracker being logged or edited; changing tracker.id resets drafts and errors. */
  tracker: HabitTracker | null;
  /** Existing entry when editing; changing initialEntry?.id resets drafts and errors. */
  initialEntry?: HabitEntryExistingRecord | null;
  /** The day a new entry starts with, as `YYYY-MM-DD`. Today without it. */
  initialDate?: string | null;
  /** Current period total shown in hero/footer and used to prefill quick_increment on create. */
  currentPeriodTotal?: number;
  /** Latest primary metric value shown in hero, composer subtitle, and footer. */
  latestValue?: HabitEntryValue | null;
  /** ISO timestamp of the latest entry, formatted in the user's `timeZone`. */
  latestOccurredAt?: string | null;
  /** Person's IANA time zone (required, no default; e.g. 'Asia/Ho_Chi_Minh', 'America/New_York'). */
  timeZone: string;
  /** Reference clock instant for resolving today's local entry date. */
  now?: Date;
  /** Optional per-field numeric bounds (in addition to server defaults). */
  fieldBounds?: Readonly<Record<string, HabitNumericFieldBounds>>;
  status?: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  canManage?: boolean;
  /** 'screen' matches Flutter FinanceFullscreenFormScaffold; 'sheet' renders inside Sheet. */
  presentation?: 'screen' | 'sheet';
  /** Controls visibility when `presentation === 'sheet'`. Defaults to true. */
  visible?: boolean;
  onSave?: (payload: HabitEntrySavePayload) => void | Promise<void>;
  /** Only rendered when editing an existing entry (`initialEntry != null`) and `canManage` is true. */
  onDeleteEntry?: (entryId: string) => void | Promise<void>;
  onPickEntryDate?: (currentDate: string) => Promise<string | null> | void;
  onClose?: () => void;
  onBack?: () => void;
  onRetry?: () => void;
  /** Told whether something typed is not saved yet. */
  onUnsavedChange?: (unsaved: boolean) => void;
  /** Above the fields, for what has to be known before saving. */
  notice?: ReactNode;
  testID?: string;
}
