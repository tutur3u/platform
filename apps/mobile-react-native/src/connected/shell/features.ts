import type { ComponentType } from 'react';
import type { WorkspaceAccess } from '../../data/workspace-access';
import type { AppCategoryId } from '../../features/apps/AppListScreen';
import type { Locale, MessageKey } from '../../l10n';
import type { Workspace } from '../../logic/workspace';
import type { IconName } from '../../ui';
import { CalendarFeature } from '../calendar/CalendarPage';
import { FinanceFeature } from '../finance/FinanceFeature';
import { HabitsFeature } from '../habits/HabitsFeature';
import { HomeFeature } from '../home/HomeFeature';
import { NotesFeature } from '../notes/NotesFeature';
import { TasksFeature } from '../tasks/TasksFeature';

export interface FeatureProps {
  readonly workspace: Workspace;
  readonly api: WorkspaceAccess;
  readonly locale: Locale;
  /** Only when the feature was opened from the apps list. */
  readonly onBack?: () => void;
  /** Opens another feature of the list. Back leads to the first tab again. */
  readonly onOpenFeature?: (id: string) => void;
}

export interface ConnectedFeature {
  readonly id: string;
  readonly name: MessageKey;
  readonly icon: IconName;
  readonly component: ComponentType<FeatureProps>;
  /** Has its own place in the bar. The bar fits four of them. */
  readonly daily?: boolean;
  /** Its group in the apps list; `work` when left out. */
  readonly category?: AppCategoryId;
}

/**
 * Every feature a signed-in person can open, in the order of the bar and the
 * apps list. The shell opens each one again from nothing after a change of
 * workspace or account. Inside a feature, a page that Back should close
 * registers with `BackHandler`; the shell runs the same step for the swipe on
 * iPhone, and hides its bars while such a page is open.
 */
export const connectedFeatures: readonly ConnectedFeature[] = [
  {
    id: 'home',
    name: 'navHome',
    icon: 'home-outline',
    component: HomeFeature,
    daily: true,
  },
  {
    id: 'tasks',
    name: 'navTasks',
    icon: 'checkbox-outline',
    component: TasksFeature,
    daily: true,
  },
  {
    id: 'calendar',
    name: 'navCalendar',
    icon: 'calendar-outline',
    component: CalendarFeature,
    daily: true,
  },
  {
    id: 'habits',
    name: 'navHabits',
    icon: 'repeat-outline',
    component: HabitsFeature,
  },
  {
    id: 'notes',
    name: 'notesTitle',
    icon: 'document-text-outline',
    component: NotesFeature,
    daily: true,
  },
  {
    id: 'finance',
    name: 'navFinance',
    icon: 'wallet-outline',
    component: FinanceFeature,
    category: 'money',
  },
];
