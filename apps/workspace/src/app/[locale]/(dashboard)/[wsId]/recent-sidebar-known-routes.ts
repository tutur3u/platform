import type { RecentSidebarIconKey } from '@tuturuuu/tasks-ui/tu-do/shared/recent-sidebar-events';

export type KnownWorkspaceRouteKey =
  | 'boards'
  | 'calendar'
  | 'chatReports'
  | 'contacts'
  | 'debts'
  | 'documents'
  | 'drive'
  | 'edufest'
  | 'feedback'
  | 'finance'
  | 'inventory'
  | 'invoices'
  | 'linkShortener'
  | 'notes'
  | 'office'
  | 'personalJournal'
  | 'projects'
  | 'sheets'
  | 'slides'
  | 'tasks'
  | 'templates'
  | 'timeTracker'
  | 'transactions'
  | 'wallets'
  | 'whiteboards'
  | 'wiki'
  | 'worlds';

export type KnownWorkspaceRouteTitles = Partial<
  Record<KnownWorkspaceRouteKey, string>
>;

export interface KnownWorkspaceRoute {
  iconKey?: RecentSidebarIconKey;
  path: string;
  subtitle?: string;
  title: string;
}

interface KnownWorkspaceRouteSpec {
  fallbackSubtitle?: string;
  fallbackTitle: string;
  iconKey?: RecentSidebarIconKey;
  path: string;
  subtitleKey?: KnownWorkspaceRouteKey;
  titleKey: KnownWorkspaceRouteKey;
}

const KNOWN_WORKSPACE_ROUTES: readonly KnownWorkspaceRouteSpec[] = [
  {
    fallbackTitle: 'Documents',
    path: '/documents',
    titleKey: 'documents',
  },
  {
    fallbackSubtitle: 'Documents',
    fallbackTitle: 'Notes',
    path: '/notes',
    subtitleKey: 'documents',
    titleKey: 'notes',
  },
  {
    fallbackSubtitle: 'Documents',
    fallbackTitle: 'Personal journal',
    path: '/personal-journal',
    subtitleKey: 'documents',
    titleKey: 'personalJournal',
  },
  {
    fallbackTitle: 'Link shortener',
    path: '/link-shortener',
    titleKey: 'linkShortener',
  },
  {
    fallbackTitle: 'Tuturuuu Wiki',
    path: '/wiki',
    titleKey: 'wiki',
  },
  {
    fallbackSubtitle: 'Office',
    fallbackTitle: 'Slides',
    path: '/office/slides',
    subtitleKey: 'office',
    titleKey: 'slides',
  },
  {
    fallbackSubtitle: 'Office',
    fallbackTitle: 'Sheets',
    path: '/office/sheets',
    subtitleKey: 'office',
    titleKey: 'sheets',
  },
  {
    fallbackTitle: 'Whiteboards',
    iconKey: 'whiteboard',
    path: '/whiteboards',
    titleKey: 'whiteboards',
  },
  {
    fallbackTitle: 'Product feedback',
    path: '/feedback',
    titleKey: 'feedback',
  },
  {
    fallbackTitle: 'Chat reports',
    path: '/chat-reports',
    titleKey: 'chatReports',
  },
  {
    fallbackTitle: 'Worlds',
    path: '/worlds',
    titleKey: 'worlds',
  },
  {
    fallbackTitle: 'EduFest 2026',
    path: '/edufest-2026',
    titleKey: 'edufest',
  },
  {
    fallbackTitle: 'Tasks',
    iconKey: 'task',
    path: '/tasks',
    titleKey: 'tasks',
  },
  {
    fallbackSubtitle: 'Tasks',
    fallbackTitle: 'Boards',
    iconKey: 'task-board',
    path: '/tasks/boards',
    subtitleKey: 'tasks',
    titleKey: 'boards',
  },
  {
    fallbackSubtitle: 'Tasks',
    fallbackTitle: 'Projects',
    iconKey: 'project',
    path: '/tasks/projects',
    subtitleKey: 'tasks',
    titleKey: 'projects',
  },
  {
    fallbackSubtitle: 'Tasks',
    fallbackTitle: 'Templates',
    iconKey: 'template',
    path: '/tasks/templates',
    subtitleKey: 'tasks',
    titleKey: 'templates',
  },
  {
    fallbackTitle: 'Finance',
    path: '/finance',
    titleKey: 'finance',
  },
  {
    fallbackSubtitle: 'Finance',
    fallbackTitle: 'Wallets',
    iconKey: 'wallet',
    path: '/finance/wallets',
    subtitleKey: 'finance',
    titleKey: 'wallets',
  },
  {
    fallbackSubtitle: 'Finance',
    fallbackTitle: 'Invoices',
    iconKey: 'invoice',
    path: '/finance/invoices',
    subtitleKey: 'finance',
    titleKey: 'invoices',
  },
  {
    fallbackSubtitle: 'Finance',
    fallbackTitle: 'Transactions',
    iconKey: 'transaction',
    path: '/finance/transactions',
    subtitleKey: 'finance',
    titleKey: 'transactions',
  },
  {
    fallbackSubtitle: 'Finance',
    fallbackTitle: 'Debts',
    iconKey: 'debt',
    path: '/finance/debts',
    subtitleKey: 'finance',
    titleKey: 'debts',
  },
  {
    fallbackTitle: 'Calendar',
    path: '/calendar',
    titleKey: 'calendar',
  },
  {
    fallbackTitle: 'Time tracker',
    path: '/time-tracker',
    titleKey: 'timeTracker',
  },
  {
    fallbackTitle: 'Drive',
    path: '/drive',
    titleKey: 'drive',
  },
  {
    fallbackTitle: 'Inventory',
    path: '/inventory',
    titleKey: 'inventory',
  },
  {
    fallbackTitle: 'Contacts',
    path: '/users',
    titleKey: 'contacts',
  },
];

export function matchKnownWorkspaceRoute(
  relativePath: string | null,
  routeTitles?: KnownWorkspaceRouteTitles
): KnownWorkspaceRoute | null {
  if (!relativePath) return null;

  let best: KnownWorkspaceRouteSpec | null = null;
  for (const route of KNOWN_WORKSPACE_ROUTES) {
    if (
      relativePath !== route.path &&
      !relativePath.startsWith(`${route.path}/`)
    ) {
      continue;
    }
    if (!best || route.path.length > best.path.length) {
      best = route;
    }
  }

  if (!best) return null;

  return {
    iconKey: best.iconKey,
    path: best.path,
    subtitle: best.subtitleKey
      ? (routeTitles?.[best.subtitleKey] ?? best.fallbackSubtitle)
      : best.fallbackSubtitle,
    title: routeTitles?.[best.titleKey] ?? best.fallbackTitle,
  };
}
