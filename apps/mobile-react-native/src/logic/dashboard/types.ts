// Matches apps/mobile/lib/features/dashboard/view/dashboard_page.dart, home_sections.dart, and features/audience_mode/audience_mode.dart

export type AudienceMode = 'general' | 'education';

export type AudienceModeSource =
  | 'override'
  | 'workspaceDefault'
  | 'account'
  | 'fallback';

export type ClassesTodayAccess = 'unknown' | 'granted' | 'denied';

export type WorkspaceLoadStatus = 'initial' | 'loading' | 'loaded' | 'error';

export type DashboardCardId =
  | 'mfaSuggestion'
  | 'greeting'
  | 'miraPrompt'
  | 'quickActions'
  | 'classesToday'
  | 'recentChats';

export type DashboardGreetingPeriod = 'morning' | 'afternoon' | 'evening';

/** Translation keys verified in apps/mobile/lib/l10n/arb/app_en.arb. */
export type DashboardGreetingKey =
  | 'homeGreetingMorning'
  | 'homeGreetingMorningNamed'
  | 'homeGreetingAfternoon'
  | 'homeGreetingAfternoonNamed'
  | 'homeGreetingEvening'
  | 'homeGreetingEveningNamed';

export type DashboardQuickActionId = 'calendar' | 'tasks' | 'focus' | 'finance';

export interface DashboardQuickActionSpec {
  readonly id: DashboardQuickActionId;
  readonly labelKey:
    | 'assistantQuickLabelCalendar'
    | 'assistantQuickLabelTasks'
    | 'assistantQuickLabelFocus'
    | 'assistantQuickLabelExpense';
  readonly promptKey:
    | 'assistantQuickPromptCalendar'
    | 'assistantQuickPromptTasks'
    | 'assistantQuickPromptFocus'
    | 'assistantQuickPromptExpense';
  readonly tone: 'info' | 'warning' | 'success' | 'primary';
}

export interface DashboardRecentChat {
  readonly id: string;
  readonly title: string | null;
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
}

export interface DashboardRecentChatItem {
  readonly id: string;
  readonly title: string | null;
  readonly titleFallbackKey: 'assistantUntitledChat' | null;
  readonly timestamp: string | null;
}

export interface DashboardProfileIdentity {
  readonly id: string;
  readonly displayName: string | null;
  readonly fullName: string | null;
}
