import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { Frame } from './frame';
import { SearchBox } from '../routes/search';
import { isSearchHere, isSettingsHere, partsOf } from './place';
import { SettingsDialog } from './settings';
import { SettingsSession } from './settings/session';

/** Settings and the search box each have a view and a document of their own, which hold nothing else. */
const Apps = isSearchHere ? SearchBox : Frame;
const Settings = () => (
  <SettingsSession>
    <SettingsDialog />
  </SettingsSession>
);
const Root = isSettingsHere ? Settings : Apps;

/** One route for every address: the frame finds the page itself, so a page keeps its state while its own address changes. */
const rootRoute = createRootRoute({
  component: Root,
  notFoundComponent: () => null,
});
const anyRoute = createRoute({ getParentRoute: () => rootRoute, path: '/$' });

const history = createHashHistory();
export const appRouter = createRouter({
  routeTree: rootRoute.addChildren([anyRoute]),
  history,
  defaultPreload: false,
});

/** The bar names an app only. If that app is open, the person stays where they are in it. */
export function goTo(place: string) {
  const [now, next] = [partsOf(history.location.pathname), partsOf(place)];
  if (
    next.length === 0 ||
    (next.length === 1 && next[0] === now[0]) ||
    next.join() === now.join()
  )
    return;
  history.push(`/${next.join('/')}`);
}
