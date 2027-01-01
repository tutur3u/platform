import { isLocalDevServer } from '@tuturuuu/start-bridge/dev-server';

interface WebOriginOptions<Env> {
  centralApiOrigin: (env: Env) => string;
  webApiOrigin?: (env: Env) => string;
}

/**
 * In the local dev server, central API calls go to the address its
 * environment names (`localDevEnvironment`: the local Web app by default). An
 * app whose deployment profile fixes `webApiOrigin` would otherwise send a
 * local session to staging or production. Builds keep their options.
 */
export function withLocalWebOrigin<Env, Options extends WebOriginOptions<Env>>(
  options: Options & WebOriginOptions<Env>
): Options {
  if (!isLocalDevServer()) return options;
  const configured = options.webApiOrigin ?? options.centralApiOrigin;
  return {
    ...options,
    webApiOrigin: undefined,
    centralApiOrigin: (env: Env) => localWebOrigin(env) ?? configured(env),
  };
}

function localWebOrigin(env: unknown): string | undefined {
  if (!env || typeof env !== 'object') return undefined;
  const value: unknown = Reflect.get(env, 'INTERNAL_WEB_API_ORIGIN');
  return typeof value === 'string' && value ? value : undefined;
}
