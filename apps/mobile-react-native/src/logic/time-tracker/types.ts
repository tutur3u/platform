// Matches apps/mobile/lib/data/models/time_tracking/*.dart and features/time_tracker/cubit/time_tracker_state.dart

export type PomodoroPhase = 'idle' | 'focus' | 'shortBreak' | 'longBreak';

export type HistoryViewMode = 'day' | 'week' | 'month';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'needs_info';

export interface TimeTrackingSession {
  readonly id: string;
  readonly title: string | null;
  readonly description: string | null;
  readonly categoryId: string | null;
  readonly categoryName: string | null;
  readonly categoryColor: string | null;
  readonly startTime: string | null;
  readonly endTime: string | null;
  readonly wsId: string | null;
  readonly userId: string | null;
  readonly taskId: string | null;
  readonly parentSessionId: string | null;
  readonly isRunningFlag: boolean | null;
  readonly durationSeconds: number | null;
  readonly wasResumed: boolean;
  readonly pendingApproval: boolean;
  readonly createdAt: string | null;
}

export interface TimeTrackingSessionPage {
  readonly sessions: readonly TimeTrackingSession[];
  readonly hasMore: boolean;
  readonly nextCursor: string | null;
}

export interface TimeTrackingBreak {
  readonly id: string;
  readonly sessionId: string | null;
  readonly breakTypeId: string | null;
  readonly breakTypeName: string | null;
  readonly breakStart: string | null;
  readonly breakEnd: string | null;
  readonly breakDurationSeconds: number | null;
  readonly notes: string | null;
  readonly createdBy: string | null;
}

export interface TimeTrackingCategory {
  readonly id: string;
  readonly name: string | null;
  readonly color: string | null;
  readonly description: string | null;
  readonly wsId: string | null;
}

export interface TimeTrackingGoal {
  readonly id: string;
  readonly wsId: string;
  readonly userId: string;
  readonly categoryId: string | null;
  readonly dailyGoalMinutes: number;
  readonly weeklyGoalMinutes: number | null;
  readonly isActive: boolean;
  readonly category: TimeTrackingCategory | null;
}

export interface DailyActivity {
  readonly date: string;
  readonly duration: number;
  readonly sessions: number;
}

export interface TimeTrackerStats {
  readonly todayTime: number;
  readonly weekTime: number;
  readonly monthTime: number;
  readonly streak: number;
  readonly dailyActivity: readonly DailyActivity[];
}

export interface TimeTrackingPeriodBreakdown {
  readonly name: string;
  readonly duration: number;
  readonly color: string;
}

export interface TimeTrackingPeriodStats {
  readonly totalDuration: number;
  readonly sessionCount: number;
  readonly breakdown: readonly TimeTrackingPeriodBreakdown[];
}

export interface PomodoroSettings {
  readonly focusMinutes: number;
  readonly shortBreakMinutes: number;
  readonly longBreakMinutes: number;
  readonly sessionsUntilLongBreak: number;
  readonly autoStartBreaks: boolean;
  readonly autoStartFocus: boolean;
}

export interface PomodoroRun {
  readonly startMs: number;
  readonly endMs: number | null;
}

export interface PomodoroState {
  readonly phase: PomodoroPhase;
  readonly deadlineMs: number | null;
  readonly remainingMs: number;
  readonly completedFocus: number;
  readonly userId: string | null;
  readonly wsId: string | null;
  readonly sessionId: string | null;
  readonly taskId: string | null;
  readonly taskName: string | null;
  readonly title: string | null;
  readonly runs: readonly PomodoroRun[];
}

export interface TimeTrackingRequest {
  readonly id: string;
  readonly workspaceId: string | null;
  readonly userId: string | null;
  readonly taskId: string | null;
  readonly categoryId: string | null;
  readonly title: string | null;
  readonly description: string | null;
  readonly userDisplayName: string | null;
  readonly userAvatarUrl: string | null;
  readonly startTime: string | null;
  readonly endTime: string | null;
  readonly images: readonly string[];
  readonly approvalStatus: ApprovalStatus;
  readonly approvedBy: string | null;
  readonly approvedByName: string | null;
  readonly approvedAt: string | null;
  readonly rejectedBy: string | null;
  readonly rejectedByName: string | null;
  readonly rejectedAt: string | null;
  readonly needsInfoRequestedByName: string | null;
  readonly rejectionReason: string | null;
  readonly needsInfoReason: string | null;
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
}
