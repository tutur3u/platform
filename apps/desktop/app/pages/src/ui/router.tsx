import { type AsyncRouteComponent, createHashHistory, createRootRoute, createRoute, createRouter, lazyRouteComponent, redirect } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { NotFoundPage } from './components/not-found';
import { PageFailed } from './components/error-state';
import { HomeView } from './routes/home';
import { parseActivity, parseCollection, parseImport, parseRecords, parseSources, type SourcesSearch } from './routes/explorer/search';
import { parseGraphSearch } from './lib/graph-search';
import { loadPages as pages } from './lib/load-pages';
import { openChatEntry } from './lib/chat-entry';
import { AppShell } from './components/app-shell';
import { BY_HAND } from '../mind/types';
import { transactions } from './lib/ledger';
import { pageLeaves } from './lib/page-motion';
import { settingsPart, settingsPlace, type SettingsTab } from './settings-navigation';

// Pages other than Home are in a second file, so Lumen opens without reading all of them first.
const TasksView = lazyRouteComponent(pages, 'TasksView');
const NotesView = lazyRouteComponent(pages, 'NotesView');
const CalendarView = lazyRouteComponent(pages, 'CalendarView');
const AllRecords = lazyRouteComponent(pages, 'AllRecords');
const SourcesView = lazyRouteComponent(pages, 'SourcesView');
const ImportPage = lazyRouteComponent(pages, 'ImportPage');
const ActivityView = lazyRouteComponent(pages, 'ActivityView');
const CollectionPage = lazyRouteComponent(pages, 'CollectionPage');
const GraphView = lazyRouteComponent(pages, 'GraphView');
const ChatView = lazyRouteComponent(pages, 'ChatView');
const BenchmarkView = lazyRouteComponent(pages, 'BenchmarkView');

/** The router waits for the page's file, so the page before it stays until then. */
const waiting = <Props,>(part: () => ReactNode, page: AsyncRouteComponent<Props>) =>
  Object.assign(part, { preload: page.preload }) as unknown as AsyncRouteComponent<object>;

type Raw = Record<string, unknown>;

const rootRoute = createRootRoute({
  component: AppShell,
  validateSearch: (search: Record<string, unknown>): { settingsTab?: SettingsTab; settingsPart?: string } => {
    const { tab, part } = settingsPlace(search.settingsTab, search.settingsPart);
    return { settingsTab: tab, settingsPart: part };
  },
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: ({ search }) => {
    throw redirect({ to: '/home', search });
  },
});

const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/home',
  validateSearch: (search: Raw): { start?: true | 'examples' } => ({ start: search.start === true || search.start === 'examples' ? search.start : undefined }),
  component: function HomeRoute() { return <HomeView start={homeRoute.useSearch().start} />; },
});

const explorerRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/explorer',
  validateSearch: parseRecords,
  component: waiting(function ExplorerRoute() { return <AllRecords search={explorerRoute.useSearch()} />; }, AllRecords),
});

const sourcesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/explorer/sources',
  validateSearch: parseSources,
  // Every link to a source from before it had a page of its own.
  beforeLoad: ({ search: { source, input, state, collection, ...shared } }) => {
    if (source && source !== BY_HAND && !input) throw redirect({ to: '/explorer/sources/$sourceId', params: { sourceId: source }, search: shared, replace: true });
  },
  component: waiting(function SourcesRoute() { return <SourcesView search={sourcesRoute.useSearch()} />; }, SourcesView),
});

const importRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/explorer/sources/$sourceId',
  validateSearch: parseImport,
  component: waiting(function ImportRoute() { return <ImportPage id={importRoute.useParams().sourceId} search={importRoute.useSearch()} />; }, ImportPage),
});

const activityRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/explorer/activity',
  validateSearch: parseActivity,
  component: waiting(function ActivityRoute() { return <ActivityView search={activityRoute.useSearch()} />; }, ActivityView),
});

/** Improve became the part of Activity that waits for an answer. */
const improveRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/explorer/improve',
  validateSearch: parseActivity,
  beforeLoad: ({ search }) => { throw redirect({ to: '/explorer/activity', search: { ...search, review: true }, replace: true }); },
});

export const collectionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/c/$collectionId',
  validateSearch: parseCollection,
  beforeLoad: ({ params, search: { layer, input, add, settingsTab, settingsPart } }) => {
    if (layer || input) throw redirect({ to: '/explorer/sources', search: { collection: params.collectionId, input, add, settingsTab, settingsPart }, replace: true });
  },
  component: CollectionPage,
});

/** Data and Autopilot became Explorer. Their addresses still open the same thing there. */
const dataRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/data',
  validateSearch: (search: Raw): SourcesSearch & { layer?: 'raw' } => ({ ...parseSources(search), layer: search.layer === 'raw' ? 'raw' : undefined }),
  beforeLoad: ({ search: { layer, input, add, settingsTab, settingsPart } }) => {
    const shared = { add, settingsTab, settingsPart };
    throw layer || input ? redirect({ to: '/explorer/sources', search: { ...shared, input, ...(input ? {} : { source: BY_HAND }) }, replace: true })
      : redirect({ to: '/explorer', search: shared, replace: true });
  },
});

const autopilotRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/autopilot',
  validateSearch: (search: Raw): { tab?: 'timeline' | 'status' } => ({ tab: search.tab === 'timeline' || search.tab === 'status' ? search.tab : undefined }),
  beforeLoad: ({ search: { tab, settingsTab, settingsPart } }) => {
    const shared = { settingsTab, settingsPart };
    throw tab === 'status' ? redirect({ to: '/explorer', search: { ...shared, autopilot: true }, replace: true })
      : redirect({ to: tab ? '/explorer/activity' : '/explorer/sources', search: shared, replace: true });
  },
});

/** Pages that became part of Settings. Their addresses still open them. */
const moved = <const Path extends string>(path: Path, page: SettingsTab | 'studio' | 'updates' | 'changelog') => createRoute({
  getParentRoute: () => rootRoute,
  path,
  validateSearch: (search: Record<string, unknown>): { tab?: string } => ({ tab: settingsPart(search.tab) }),
  beforeLoad: ({ search }) => {
    const { tab, part } = settingsPlace(page, search.tab);
    throw redirect({ to: '/home', search: { settingsTab: tab, settingsPart: part }, replace: true });
  },
});
const profileRoute = moved('/profile', 'profile');
const studioRoute = moved('/studio', 'studio');
const insightsRoute = moved('/insights', 'insights');
const logsRoute = moved('/logs', 'logs');
const guideRoute = moved('/guide', 'guide');
const changelogRoute = moved('/changelog', 'changelog');
const updatesRoute = moved('/updates', 'updates');

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  beforeLoad: ({ search }) => {
    throw redirect({ to: '/home', search: { settingsTab: search.settingsTab ?? 'general', settingsPart: search.settingsPart }, replace: true });
  },
});

/**
 * Views live in the address's fragment: the server answers only `/`, and the session token
 * arrives in the fragment once and is removed before the router starts.
 */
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

const graphRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/graph',
  validateSearch: parseGraphSearch,
  component: waiting(function GraphRoute() {
    const search = graphRoute.useSearch();
    const navigate = graphRoute.useNavigate();
    return <GraphView search={search} onSearch={({ view, review, source }) => void navigate({ search: { view, review, source }, replace: true })} />;
  }, GraphView),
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

const benchmarkRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/benchmark',
  component: BenchmarkView,
});

/** Finance became the totals of Transactions. */
const financeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/finance',
  beforeLoad: ({ search: { settingsTab, settingsPart } }) => {
    throw redirect({ to: '/c/$collectionId', params: { collectionId: transactions }, search: { as: 'totals', settingsTab, settingsPart }, replace: true });
  },
});

/** The app's own router answers these two. Here they only give the links to them their types. */
const appsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/apps' });
const appSignInRoute = createRoute({ getParentRoute: () => rootRoute, path: '/apps/$appId/sign-in' });

export const router = createRouter({
  routeTree: rootRoute.addChildren([indexRoute, homeRoute, profileRoute, explorerRoute, sourcesRoute, importRoute, activityRoute, improveRoute, collectionRoute, dataRoute, autopilotRoute, tasksRoute, notesRoute, calendarRoute, financeRoute, updatesRoute, settingsRoute, logsRoute, graphRoute, chatRoute, insightsRoute, guideRoute, changelogRoute, studioRoute, benchmarkRoute, appsRoute, appSignInRoute]),
  history: createHashHistory(),
  defaultPreload: false,
  defaultNotFoundComponent: NotFoundPage,
  // A page that fails keeps the navigation around it.
  defaultErrorComponent: PageFailed,
  defaultViewTransition: { types: pageLeaves },
});
// Only the page before is a picture. The next one is live from its first frame.
router.subscribe('onBeforeRouteMount', () => document.documentElement.removeAttribute('data-leaving'));

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
