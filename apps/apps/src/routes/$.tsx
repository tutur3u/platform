import { createFileRoute, notFound } from '@tanstack/react-router';
import { appRelativePathname } from '@tuturuuu/start-bridge/app-url';
import { AppsGatewayPage } from '../native/gateway-page';

/**
 * Start hydration resets the browser router to its build-time basepath, so on
 * a runtime mount (`tuturuuu.com/apps`) the browser reads the mount root as a
 * splat while the server resolves it as `/`. That root renders the gateway;
 * every other splat path is a 404.
 */
export function isMountedRoot(pathname: string): boolean {
  return appRelativePathname(pathname, undefined).replace(/\/+$/u, '') === '';
}

export const Route = createFileRoute('/$')({
  beforeLoad: ({ location }) => {
    if (!isMountedRoot(location.pathname)) throw notFound();
  },
  component: AppsGatewayPage,
  head: ({ match }) =>
    isMountedRoot(match.pathname)
      ? {}
      : { meta: [{ name: 'robots', content: 'noindex, nofollow' }] },
});
