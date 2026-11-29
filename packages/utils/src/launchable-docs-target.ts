import {
  getAppProductionBaseUrl,
  isAppMounted,
  SHARED_APP_ORIGIN,
} from './app-mounts';

/**
 * Production Documents launches go to the Docs satellite at
 * tuturuuu.com/docs once that mount is active. Until then Web's Documents
 * pages stay the target: `/{wsId}/documents` for a workspace or path, and
 * the `/docs` entry otherwise.
 */
export function mountedDocsTarget(
  app: { slug: string; productionUrl: string },
  origin: string,
  resolvedPath: string,
  { environment, target }: { environment: string; target: boolean }
): [origin: string, path: string] {
  if (app.slug !== 'documents' || environment !== 'production')
    return [origin, resolvedPath];
  if (isAppMounted('docs-app'))
    return [
      getAppProductionBaseUrl('docs-app', app.productionUrl),
      resolvedPath,
    ];
  return [
    SHARED_APP_ORIGIN,
    target ? `${resolvedPath.replace(/\/+$/u, '')}/documents` : '/docs',
  ];
}
