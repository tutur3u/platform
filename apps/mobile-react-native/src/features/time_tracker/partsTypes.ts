import type { FirstDayOfWeekPreference } from '../../logic/shared/firstDayOfWeek';
import type {
  ApprovalStatus,
  PomodoroPhase,
  PomodoroSettings,
} from '../../logic/time-tracker/types';

/** All 14 Flutter time-tracking category color tokens (create_category_sheet.dart). */
export type TimeCategoryColorToken =
  | 'RED'
  | 'ORANGE'
  | 'YELLOW'
  | 'LIME'
  | 'GREEN'
  | 'TEAL'
  | 'CYAN'
  | 'SKY'
  | 'BLUE'
  | 'INDIGO'
  | 'PURPLE'
  | 'PINK'
  | 'ROSE'
  | 'GRAY';

export const TIME_CATEGORY_COLOR_TOKENS: readonly TimeCategoryColorToken[] = [
  'RED',
  'ORANGE',
  'YELLOW',
  'LIME',
  'GREEN',
  'TEAL',
  'CYAN',
  'SKY',
  'BLUE',
  'INDIGO',
  'PURPLE',
  'PINK',
  'ROSE',
  'GRAY',
] as const;

export interface TimeCategoryRecord {
  readonly id: string;
  readonly name: string;
  readonly color?: TimeCategoryColorToken | string | null;
  readonly description?: string | null;
  readonly wsId?: string | null;
  readonly syncPending?: boolean;
  /** Additional fields not shown in the form, carried forward unchanged on save. */
  readonly preservedFields?: Readonly<Record<string, unknown>>;
}

export interface TimeCategorySavePayload {
  readonly name: string;
  readonly color: TimeCategoryColorToken;
  readonly description: string | null;
}

export type TimeTaskLinkFilter = 'assigned_to_me' | 'all';

export type TimeTaskPriority = 'critical' | 'high' | 'normal' | 'low';

export interface TimeTaskLinkOption {
  readonly id: string;
  readonly name: string;
  readonly displayNumber?: number | null;
  readonly ticketPrefix?: string | null;
  readonly boardName?: string | null;
  readonly listName?: string | null;
  readonly priority?: TimeTaskPriority | string | null;
  /** ISO-8601 timestamp parsed via shared zonedTime. */
  readonly startDate?: string | null;
  /** ISO-8601 timestamp parsed via shared zonedTime. */
  readonly endDate?: string | null;
  readonly assigneeCount: number;
}

export interface PomodoroSettingsRecord extends PomodoroSettings {
  /** Additional settings fields not shown in the form, preserved on save. */
  readonly preservedFields?: Readonly<Record<string, unknown>>;
}

export interface ThresholdSettingsSavePayload {
  /** `null` when approval is not required; whole integer >= 0 otherwise (0 = all entries). */
  readonly threshold: number | null;
  /** Whole integer >= 0 minutes; 0 disables status reverts. */
  readonly statusChangeGracePeriodMinutes: number;
}

export type ProofImageState =
  | 'existing'
  | 'pending'
  | 'uploading'
  | 'uploaded'
  | 'failed';

export interface TimeRequestProofImage {
  readonly id: string;
  /** Server storage path for existing images, or local identifier for newly picked images. */
  readonly path: string;
  readonly name: string;
  /** File size in bytes, if known. */
  readonly sizeBytes?: number | null;
  readonly state: ProofImageState;
  /** Must be a checked `https://` URL before rendering or opening; non-https URLs are blocked. */
  readonly url?: string | null;
  readonly isExisting?: boolean;
}

export interface TimeRequestEditRecord {
  readonly id: string;
  readonly title: string;
  readonly description?: string | null;
  /** ISO-8601 start timestamp. */
  readonly startTime: string;
  /** ISO-8601 end timestamp. */
  readonly endTime: string;
  readonly status: ApprovalStatus;
  readonly requesterName: string;
  readonly images: readonly TimeRequestProofImage[];
  /** Unshown fields carried through unchanged on save. */
  readonly categoryId?: string | null;
  readonly taskId?: string | null;
  readonly workspaceId?: string | null;
  readonly userId?: string | null;
  readonly preservedFields?: Readonly<Record<string, unknown>>;
}

export interface TimeRequestFullEditPayload {
  readonly title: string;
  readonly description: string;
  /** Exact original ISO string when untouched, or resolved ISO-8601 UTC start timestamp. */
  readonly startTime: string;
  /** Exact original ISO string when untouched, or resolved ISO-8601 UTC end timestamp. */
  readonly endTime: string;
  readonly removedImages?: readonly string[];
  readonly newImagePaths?: readonly string[];
}

export type TimeRequestActivityAction =
  | 'created'
  | 'content_updated'
  | 'status_changed'
  | 'comment_added'
  | 'comment_updated'
  | 'comment_deleted'
  | 'unknown';

export interface TimeRequestActivityFieldChange {
  readonly old: string | null;
  readonly new: string | null;
}

export interface TimeRequestActivityItem {
  readonly id: string;
  readonly requestId: string;
  readonly actionType: TimeRequestActivityAction;
  readonly actorId: string;
  readonly actorDisplayName?: string | null;
  readonly actorHandle?: string | null;
  readonly actorAvatarUrl?: string | null;
  readonly previousStatus?: ApprovalStatus | null;
  readonly newStatus?: ApprovalStatus | null;
  readonly feedbackReason?: string | null;
  readonly changedFields?: Readonly<
    Record<string, TimeRequestActivityFieldChange>
  > | null;
  readonly commentContent?: string | null;
  readonly createdTitle?: string | null;
  /** ISO-8601 timestamp parsed via shared zonedTime. */
  readonly createdAt: string;
}

export interface TimeRequestLastModifiedMeta {
  readonly status: ApprovalStatus;
  readonly approvedByName?: string | null;
  readonly approvedAt?: string | null;
  readonly rejectedByName?: string | null;
  readonly rejectedAt?: string | null;
  readonly needsInfoRequestedByName?: string | null;
}

export type TimeRequestDecisionKind =
  | 'approve'
  | 'reject'
  | 'needs_info'
  | 'resubmit';

export type TimeRequestDecisionPayload =
  | { readonly action: 'approve' }
  | { readonly action: 'reject'; readonly rejection_reason: string }
  | { readonly action: 'needs_info'; readonly needs_info_reason: string }
  | { readonly action: 'resubmit' };

export type HeatmapViewMode =
  | 'original'
  | 'hybrid'
  | 'calendarOnly'
  | 'compactCards';

export interface TimeHeatmapActivityDay {
  /** Calendar date key `YYYY-MM-DD`. */
  readonly dateKey: string;
  /** Whole seconds tracked on this day (`>= 0`). */
  readonly durationSeconds: number;
  readonly sessions: number;
}

export interface TimeHeatmapCalendarConfig {
  readonly timeZone?: string;
  readonly userFirstDayOfWeek?: FirstDayOfWeekPreference;
  readonly workspaceFirstDayOfWeek?: FirstDayOfWeekPreference;
}

export interface FocusRingDisplayProps {
  readonly phase: PomodoroPhase;
  /** Whole seconds remaining in the current phase. */
  readonly remainingSeconds: number;
  /** Whole seconds configured for the current phase. */
  readonly totalSeconds: number;
  readonly remainingLabel: string;
  readonly phaseLabel: string;
}
