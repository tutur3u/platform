import type { ScreenStatus } from '../../ui';

export interface ProfileOverviewIdentity {
  readonly id: string;
  readonly displayName?: string | null;
  readonly fullName?: string | null;
  readonly email?: string | null;
  readonly bio?: string | null;
  readonly avatarUrl?: string | null;
}

export interface ProfileFocusTimeStats {
  readonly todayTime: number;
  readonly weekTime: number;
  readonly monthTime: number;
}

export type ProfileSectionLoadStatus = 'loading' | 'ready' | 'error';

export interface ProfileFocusTimeState {
  readonly status: ProfileSectionLoadStatus;
  readonly stats: ProfileFocusTimeStats | null;
  readonly errorMessage?: string | null;
}

export interface ProfileCreditsData {
  readonly remaining: number;
  readonly totalAllocated: number;
  readonly totalUsed: number;
  readonly tier: string;
  readonly periodEnd?: string | Date | null;
}

export interface ProfileCreditsState {
  readonly status: ProfileSectionLoadStatus;
  readonly credits: ProfileCreditsData | null;
  readonly errorMessage?: string | null;
}

export interface ProfileWorkspaceSummary {
  readonly id: string;
  readonly name?: string | null;
  readonly tier?: string | null;
  readonly personal?: boolean;
}

export type ProfileTimelineSource = 'tasks' | 'calendar' | 'finance' | 'notes';

export type ProfileTimelineOpenableType =
  | 'task'
  | 'transaction'
  | 'note'
  | 'calendar';

export type ProfileTimelineItemType =
  | ProfileTimelineOpenableType
  | (string & {});

export interface ProfileTimelineItem {
  readonly id: string;
  readonly type: ProfileTimelineItemType;
  readonly createdAt: string | Date;
  readonly scope: string;
  readonly title?: string | null;
  readonly boardId?: string | null;
}

export interface ProfileTimelineFilter {
  readonly todayOnly: boolean;
  readonly source: ProfileTimelineSource | null;
  readonly query: string;
}

export type ProfileTimelineAvailability =
  | 'complete'
  | 'partial'
  | 'unavailable';

export interface ProfileTimelinePreviewState {
  readonly status: ProfileSectionLoadStatus;
  readonly items: readonly ProfileTimelineItem[];
  readonly partial?: boolean;
  readonly limited?: boolean;
  readonly accessDenied?: boolean;
}

export interface ProfileDailyActivity {
  readonly date: string | Date;
  readonly duration: number;
}

export interface ProfileSharedActivityStats {
  readonly todayTime: number;
  readonly weekTime: number;
  readonly monthTime: number;
  readonly dailyActivity: readonly ProfileDailyActivity[];
}

export interface ProfileSharedActivityMember {
  readonly id: string;
  readonly name?: string | null;
  /** Non-shared or hidden entries are strictly excluded from UI and accessibility labels. */
  readonly isShared?: boolean;
  readonly hidden?: boolean;
}

export type ProfileActionResult =
  | void
  | { readonly ok: true }
  | { readonly ok: false; readonly message?: string };

export interface ProfileSharedActivitySheetState {
  readonly status: ScreenStatus;
  readonly stats: ProfileSharedActivityStats | null;
}
