// Matches apps/mobile/lib/features/dashboard/view/dashboard_page.dart, home_sections.dart, features/audience_mode/audience_mode.dart, and features/assistant/widgets/assistant_quick_actions.dart

import type {
  AudienceMode,
  AudienceModeSource,
  ClassesTodayAccess,
  DashboardCardId,
  DashboardQuickActionSpec,
  DashboardRecentChat,
  DashboardRecentChatItem,
  WorkspaceLoadStatus,
} from './types';

export const HOME_RECENT_CHATS_LIMIT = 5;
export const CLASSES_TODAY_HOME_WIDGET_ID = 'classes_today';

const AUDIENCE_HOME_WIDGETS: Readonly<Record<AudienceMode, readonly string[]>> =
  {
    general: [],
    education: [CLASSES_TODAY_HOME_WIDGET_ID],
  };

export const DASHBOARD_QUICK_ACTIONS: readonly DashboardQuickActionSpec[] = [
  {
    id: 'calendar',
    labelKey: 'assistantQuickLabelCalendar',
    promptKey: 'assistantQuickPromptCalendar',
    tone: 'info',
  },
  {
    id: 'tasks',
    labelKey: 'assistantQuickLabelTasks',
    promptKey: 'assistantQuickPromptTasks',
    tone: 'warning',
  },
  {
    id: 'focus',
    labelKey: 'assistantQuickLabelFocus',
    promptKey: 'assistantQuickPromptFocus',
    tone: 'success',
  },
  {
    id: 'finance',
    labelKey: 'assistantQuickLabelExpense',
    promptKey: 'assistantQuickPromptExpense',
    tone: 'primary',
  },
];

export function parseAudienceMode(raw: unknown): AudienceMode | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'general') return 'general';
  if (normalized === 'education') return 'education';
  return null;
}

/**
 * Resolves audience mode in strict precedence order:
 * personal override -> workspace default -> account -> fallback ('general').
 */
export function resolveAudienceMode(input: {
  readonly override?: AudienceMode | null;
  readonly workspaceDefault?: AudienceMode | null;
  readonly account?: AudienceMode | null;
}): { readonly mode: AudienceMode; readonly source: AudienceModeSource } {
  if (input.override !== undefined && input.override !== null) {
    return { mode: input.override, source: 'override' };
  }
  if (input.workspaceDefault !== undefined && input.workspaceDefault !== null) {
    return { mode: input.workspaceDefault, source: 'workspaceDefault' };
  }
  if (input.account !== undefined && input.account !== null) {
    return { mode: input.account, source: 'account' };
  }
  return { mode: 'general', source: 'fallback' };
}

/** Responsive column count for the 4 quick-action tiles: 1 (<272dp), 2 (272..599dp), 4 (>=600dp). */
export function resolveQuickActionGridColumns(widthDp: number): 1 | 2 | 4 {
  if (widthDp >= 600) return 4;
  if (widthDp >= 272) return 2;
  return 1;
}

/** Trims a dashboard Mira prompt; returns null when blank so empty prompts cannot submit. */
export function normalizeDashboardPrompt(rawText: string): string | null {
  const trimmed = rawText.trim();
  return trimmed.length === 0 ? null : trimmed;
}

export type DashboardScreenMode =
  | 'loading'
  | 'workspaceEmpty'
  | 'workspaceError'
  | 'ready';

export type RecentChatsSectionState = 'loading' | 'error' | 'empty' | 'ready';

export interface DashboardLayoutInput {
  readonly workspaceId: string | null;
  readonly workspaceStatus: WorkspaceLoadStatus;
  readonly audienceMode: AudienceMode;
  readonly classesTodayAccess: ClassesTodayAccess;
  readonly classesTodayCount?: number;
  readonly showMfaSuggestion?: boolean;
  /** Null while first fetch is still in flight. */
  readonly recentChats: readonly DashboardRecentChat[] | null;
  readonly recentChatsFailed: boolean;
}

export interface DashboardCounts {
  readonly visibleCardCount: number;
  readonly quickActionCount: number;
  readonly totalRecentChats: number;
  readonly displayedRecentChatCount: number;
  readonly classesTodayCount: number;
}

export interface DashboardLayout {
  readonly screenMode: DashboardScreenMode;
  readonly visibleCards: readonly DashboardCardId[];
  readonly showClassesTodayCard: boolean;
  readonly recentChatsState: RecentChatsSectionState;
  readonly recentChats: readonly DashboardRecentChatItem[];
  readonly counts: DashboardCounts;
}

/**
 * Computes which dashboard cards render, their exact vertical order, recent
 * chat truncation/fallback, and counts.
 */
export function resolveDashboardLayout(
  input: DashboardLayoutInput
): DashboardLayout {
  if (input.workspaceId === null || input.workspaceId.trim().length === 0) {
    let screenMode: DashboardScreenMode;
    switch (input.workspaceStatus) {
      case 'initial':
      case 'loading':
        screenMode = 'loading';
        break;
      case 'error':
        screenMode = 'workspaceError';
        break;
      case 'loaded':
        screenMode = 'workspaceEmpty';
        break;
      default: {
        const exhaustive: never = input.workspaceStatus;
        return exhaustive;
      }
    }
    return {
      screenMode,
      visibleCards: [],
      showClassesTodayCard: false,
      recentChatsState: 'empty',
      recentChats: [],
      counts: {
        visibleCardCount: 0,
        quickActionCount: 0,
        totalRecentChats: 0,
        displayedRecentChatCount: 0,
        classesTodayCount: 0,
      },
    };
  }

  const modeWidgets = AUDIENCE_HOME_WIDGETS[input.audienceMode];
  const showClassesTodayCard =
    modeWidgets.includes(CLASSES_TODAY_HOME_WIDGET_ID) &&
    input.classesTodayAccess === 'granted';

  const visibleCards: DashboardCardId[] = [];
  if (input.showMfaSuggestion === true) {
    visibleCards.push('mfaSuggestion');
  }
  visibleCards.push('greeting', 'miraPrompt', 'quickActions');
  if (showClassesTodayCard) {
    visibleCards.push('classesToday');
  }
  visibleCards.push('recentChats');

  // Preserve previously loaded rows if a background refresh fails (`failed = chats == null`).
  let recentChatsState: RecentChatsSectionState;
  let displayedChats: DashboardRecentChatItem[] = [];
  const totalRecentChats = input.recentChats?.length ?? 0;

  if (input.recentChats === null) {
    recentChatsState = input.recentChatsFailed ? 'error' : 'loading';
  } else if (input.recentChats.length === 0) {
    recentChatsState = 'empty';
  } else {
    recentChatsState = 'ready';
    displayedChats = input.recentChats
      .slice(0, HOME_RECENT_CHATS_LIMIT)
      .map((chat) => {
        const trimmedTitle = chat.title?.trim() ?? '';
        return {
          id: chat.id,
          title: trimmedTitle.length > 0 ? trimmedTitle : null,
          titleFallbackKey:
            trimmedTitle.length > 0 ? null : 'assistantUntitledChat',
          timestamp: chat.updatedAt ?? chat.createdAt,
        };
      });
  }

  return {
    screenMode: 'ready',
    visibleCards,
    showClassesTodayCard,
    recentChatsState,
    recentChats: displayedChats,
    counts: {
      visibleCardCount: visibleCards.length,
      quickActionCount: DASHBOARD_QUICK_ACTIONS.length,
      totalRecentChats,
      displayedRecentChatCount: displayedChats.length,
      classesTodayCount: showClassesTodayCard
        ? (input.classesTodayCount ?? 0)
        : 0,
    },
  };
}
