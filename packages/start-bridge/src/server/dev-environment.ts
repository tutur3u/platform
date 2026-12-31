import { resolveTuturuuuWebAppUrl } from '@tuturuuu/utils/next-config';

/**
 * Worker bindings of the local dev server: the developer's process
 * environment, with the central Web API at the local Web app unless one of
 * its settings names another address. A Worker's own fallback is production.
 */
export function localDevEnvironment(
  env: Record<string, string | undefined>
): Record<string, string | undefined> {
  return {
    ...env,
    INTERNAL_WEB_API_ORIGIN: resolveTuturuuuWebAppUrl({ env }),
  };
}
