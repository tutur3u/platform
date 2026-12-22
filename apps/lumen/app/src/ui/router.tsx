import { createHashHistory, createRootRoute, createRoute, createRouter, redirect } from '@tanstack/react-router';
import { UpdatesView } from './routes/updates';
import { TasksView } from './routes/tasks';
import { NotesView } from './routes/notes';
import { CalendarView } from './routes/calendar';
import { FinanceView } from './routes/finance';
import { AllDataView } from './components/all-data-view';
import { parseDataSearch, type DataSearch } from './components/data-frame';
import { ChangelogView } from './components/changelog-view';
import { GuideView } from './components/guide-view';
import { openChatEntry } from './lib/chat-entry';
import { ChatView } from './components/chat-view';
import { AppShell } from './components/app-shell';
import { CollectionPage } from './components/collection-page';
import { StudioPage } from './components/studio';
import { GraphView } from './components/graph-view';
import { InsightsView, insightTab, type InsightTab } from './components/insights-view';
import { LogsView } from './components/logs-view';
import { LEGACY_SETTINGS_TABS, legacySettingsTab, parseSettingsSearch, type LegacySettingsTab, type SettingsTab } from './settings-navigation';

export interface CollectionSearch extends DataSearch {
  /** The record open in the side panel. */
  record?: string;
  /** Only records whose tags include this one. */
  tag?: string;
  /** Tasks only: open, overdue or done. */
  status?: 'open' | 'overdue' | 'done';
}

const rootRoute = createRootRoute({
  component: AppShell,
  validateSearch: (search: Record<string, unknown>): { settingsTab?: SettingsTab | LegacySettingsTab } => ({
    settingsTab: parseSettingsSearch(search.settingsTab),
  }),
  beforeLoad: ({ search }) => {
    const legacy = legacySettingsTab(search.settingsTab);
    if (legacy) throw redirect({ to: LEGACY_SETTINGS_TABS[legacy].to, search: { tab: LEGACY_SETTINGS_TABS[legacy].tab }, replace: true });
  },
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: ({ search }) => {
    throw redirect({ to: '/data', search });
  },
});

export const collectionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/c/$collectionId',
  validateSearch: (search: Record<string, unknown>): CollectionSearch => ({
    ...parseDataSearch(search),
    record: typeof search.record === 'string' ? search.record : undefined,
    tag: typeof search.tag === 'string' && search.tag ? search.tag : undefined,
    status: search.status === 'open' || search.status === 'overdue' || search.status === 'done' ? search.status : undefined,
  }),
  component: CollectionPage,
});

export const dataRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/data',
  validateSearch: parseDataSearch,
  component: AllDataView,
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  beforeLoad: ({ search }) => {
    throw redirect({
      to: '/c/$collectionId', params: { collectionId: 'default-notes' },
      search: { settingsTab: search.settingsTab ?? 'general' }, replace: true,
    });
  },
});

/**
 * Views live in the address's fragment: the server answers only `/`, and the session token
 * arrives in the fragment once and is removed before the router starts.
 */
const logsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/logs',
  component: LogsView,
});

export const chatRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/chat',
  validateSearch: (search: Record<string, unknown>): { thread?: string; empty?: boolean } => ({
    empty: search.empty === true || undefined,
    thread: typeof search.thread === 'string' && /^[a-z0-9-]{1,100}$/.test(search.thread) ? search.thread : undefined,
  }),
  beforeLoad: async ({ search, preload, abortController }) => {
    if (preload || search.empty || search.thread || search.settingsTab) return;
    const thread = await openChatEntry(abortController.signal);
    if (thread && !abortController.signal.aborted) throw redirect({ to: '/chat', search: { thread }, replace: true });
  },
  component: ChatView,
});

const insightsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/insights',
  validateSearch: (search: Record<string, unknown>): { tab?: InsightTab } => ({ tab: insightTab(search.tab) }),
  component: function InsightsRoute() {
    const search = insightsRoute.useSearch();
    const navigate = insightsRoute.useNavigate();
    return <InsightsView selected={search.tab ?? 'usage'} change={(tab) => void navigate({ search: { tab }, replace: true })} />;
  },
});

const changelogRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/changelog',
  component: ChangelogView,
});

const guideRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/guide',
  component: GuideView,
});

const studioRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/studio',
  component: StudioPage,
});

const graphRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/graph',
  component: GraphView,
});

const updatesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/updates',
  component: UpdatesView,
});

const tasksRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/tasks',
  component: TasksView,
});

const notesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/notes',
  component: NotesView,
});

const calendarRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/calendar',
  component: CalendarView,
});

const financeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/finance',
  component: FinanceView,
});

export const router = createRouter({
  routeTree: rootRoute.addChildren([indexRoute, collectionRoute, dataRoute, tasksRoute, notesRoute, calendarRoute, financeRoute, updatesRoute, settingsRoute, logsRoute, graphRoute, chatRoute, insightsRoute, guideRoute, changelogRoute, studioRoute]),
  history: createHashHistory(),
  defaultPreload: false,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
