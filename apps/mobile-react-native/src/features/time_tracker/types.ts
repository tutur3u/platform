import type { SorbetHueName } from '../../ui';

export type PomodoroPhase = 'idle' | 'focus' | 'shortBreak' | 'longBreak';

export interface FocusTimerSnapshot {
  phase: PomodoroPhase;
  isPaused: boolean;
  /** Preformatted countdown string from domain logic (e.g., "24:30"). */
  remainingLabel: string;
  /** Focus minutes configured for summary text. */
  focusMinutes: number;
  /** Short break minutes configured for summary text. */
  shortBreakMinutes: number;
  /** Current focus cycle number (1-based) and total before long break. */
  cycleCurrent: number;
  cycleTotal: number;
  sessionTitle?: string | null;
  linkedTaskName?: string | null;
  /** Preformatted break time excluded from the tracked session, if any. */
  breakTimeLabel?: string | null;
  hasConflictRunning?: boolean;
  hasConflictPaused?: boolean;
}

export interface TimeGoalCategoryOption {
  id: string;
  name: string;
}

export interface TimeGoalItem {
  id: string;
  categoryId: string | null;
  categoryName?: string | null;
  dailyTargetMinutes: number;
  weeklyTargetMinutes?: number | null;
  /** Preformatted daily progress text from domain logic (e.g., "2h / 4h"). */
  dailyProgressLabel: string;
  /** Preformatted weekly progress text from domain logic. */
  weeklyProgressLabel?: string | null;
  /** Clamped 0..100 completion percent from domain logic. */
  dailyPercent: number;
  weeklyPercent?: number | null;
  isActive: boolean;
  syncPending?: boolean;
}

export interface TimeGoalCreatePayload {
  readonly categoryId?: string | null;
  readonly dailyGoalMinutes: number;
  readonly weeklyGoalMinutes?: number | null;
  readonly isActive?: boolean;
}

export interface TimeGoalPatchPayload {
  readonly categoryId?: string | null;
  readonly dailyGoalMinutes?: number;
  readonly weeklyGoalMinutes?: number | null;
  readonly isActive?: boolean;
}

export type TimeGoalSavePayload = TimeGoalCreatePayload | TimeGoalPatchPayload;

export type TimeRequestDecisionPayload =
  | { readonly action: 'approve' }
  | { readonly action: 'reject'; readonly rejection_reason: string }
  | { readonly action: 'needs_info'; readonly needs_info_reason: string }
  | { readonly action: 'resubmit' };

export type TimeRequestStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'needs_info';

export type TimeRequestFilterStatus = 'all' | TimeRequestStatus;

export interface TimeRequestComment {
  id: string;
  authorName: string;
  content: string;
  createdAtLabel: string;
  /** ISO-8601 creation timestamp parsed via shared parseTimestamp for live 15-minute edit/delete expiry. */
  createdAt?: string | null;
  canEdit?: boolean;
  canDelete?: boolean;
}

export interface TimeRequestItem {
  id: string;
  title: string;
  description?: string | null;
  requesterName: string;
  status: TimeRequestStatus;
  /** Preformatted time range and net duration (breaks already excluded) from domain logic. */
  timeRangeLabel: string;
  durationLabel: string;
  proofImageCount: number;
  maxProofImages?: number;
  /** Resolved https proof image URLs for thumbnail gallery and preview. */
  proofImageUrls?: readonly string[];
  rejectionReason?: string | null;
  needsInfoReason?: string | null;
  /** ISO timestamp when approved, used with grace period for live revert eligibility. */
  approvedAt?: string | null;
  /** ISO timestamp when rejected, used with grace period for live revert eligibility. */
  rejectedAt?: string | null;
  /** Generic ISO timestamp fallback when approved/rejected. */
  decidedAt?: string | null;
  /** Fallback revert flag when grace-period settings/timestamps are not provided. */
  canRevertStatus?: boolean;
  canResubmit?: boolean;
  canEdit?: boolean;
  syncPending?: boolean;
  comments?: readonly TimeRequestComment[];
}

export interface TimeRequestUserOption {
  id: string;
  name: string;
}

export type TimeStatsScope = 'personal' | 'workspace';
export type TimeStatsPeriod = 'day' | 'week' | 'month';

export interface TimeHeatmapDay {
  dateKey: string;
  label: string;
  /** 0..4 intensity level computed by domain logic. */
  level: 0 | 1 | 2 | 3 | 4;
  durationLabel: string;
}

export interface TimeStatsSessionRow {
  id: string;
  title: string;
  categoryName?: string | null;
  categoryTone?: SorbetHueName;
  userName?: string | null;
  /** Preformatted net duration (breaks excluded) from domain logic. */
  durationLabel: string;
  /** Preformatted break time excluded from this session, if non-zero. */
  breakDurationLabel?: string | null;
  timeRangeLabel: string;
}

export interface TimeStatsSummary {
  todayLabel: string;
  weekLabel: string;
  monthLabel: string;
  streakLabel: string;
  periodTotalLabel?: string | null;
  /** Preformatted total break duration excluded in this period, if any. */
  periodBreakLabel?: string | null;
  activeUsersCount?: number | null;
  totalSessionsCount?: number | null;
  runningSessionsCount?: number | null;
  trackedThisYearLabel?: string | null;
  heatmapDays?: readonly TimeHeatmapDay[];
  sessions: readonly TimeStatsSessionRow[];
}
