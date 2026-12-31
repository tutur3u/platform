// App-owned start-bridge Worker options for lettin: the codemod created this
// file and never overwrites it. See "Worker options" in
// apps/docs/build/devops/start-bridge-codemod.mdx.
import {
  isLocalDevServer,
  isLoopbackHostname,
} from '@tuturuuu/start-bridge/dev-server';
import {
  appRobots,
  createRootResponsePolicy,
} from '@tuturuuu/start-bridge/response-policy';
import {
  type BridgeAppConfig,
  defineBridgeAppConfig,
} from '@tuturuuu/start-bridge/start/app-config';

/** Web origin used when `INTERNAL_WEB_API_ORIGIN` is unset. */
export const DEFAULT_WEB_API_ORIGIN = 'https://tuturuuu.com';

/**
 * Hosts that run Web's `proxy.ts`. Lettin forwards every unowned `/api/*`
 * request to one of them and relies on that proxy for the API cost guard and
 * the CSRF check, so a forward target outside this list is refused.
 */
export const WEB_API_HOSTS = [
  'tuturuuu.com',
  'web.tutur3u.com',
  'web-api.tuturuuu.com',
] as const;

/**
 * True only in the build of `cloudflare/e2e-serve.mjs`. Both values are fixed
 * when the Worker is built, so no runtime binding can turn this on. Plain Node
 * loads this file too and has no `import.meta.env`.
 */
const e2eLoopback =
  import.meta.env?.VITE_LETTIN_E2E_LOOPBACK === '1' &&
  import.meta.env?.VITE_LETTIN_NATIVE_PROFILE === 'staging';

/** The local Web the loopback build talks to, instead of any deployed Web. */
const E2E_WEB_ORIGINS = ['http://127.0.0.1:7803', 'http://localhost:7803'];

/** `TUTURUUU_WEB_API_HOSTS` entries must be exact, dotted DNS hostnames. */
const HOSTNAME =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;

export interface LettinApiEnv {
  /** Central Web origin for `/api/*`; unset keeps `DEFAULT_WEB_API_ORIGIN`. */
  INTERNAL_WEB_API_ORIGIN?: string;
  /**
   * Comma-separated exact hostnames of extra Web deployments (a staging Web
   * Worker or a local Web dev host) that `INTERNAL_WEB_API_ORIGIN` may name,
   * on top of `WEB_API_HOSTS`. Never derived from a request.
   */
  TUTURUUU_WEB_API_HOSTS?: string;
}

function allowedWebApiHosts(env: LettinApiEnv) {
  const extra = (env.TUTURUUU_WEB_API_HOSTS ?? '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter((host) => HOSTNAME.test(host));
  return new Set<string>([...WEB_API_HOSTS, ...extra]);
}

/**
 * The one Web origin every Worker read of `INTERNAL_WEB_API_ORIGIN` resolves
 * through: the `/api/*` forward, the proxy rewrite allowlist and the startup
 * gate in `cloudflare/worker.ts`. Unset keeps the production Web origin; a
 * set value must be exactly an `https` origin (no credentials, port, path,
 * query, fragment or surrounding text) on an allowed Web host. Anything else,
 * including a blank value, throws, so the request fails closed with the
 * bridge's generic 500 instead of reaching a host that does not run Web's
 * API guard. Only the local dev server also admits a loopback Web app.
 */
export function resolveWebApiOrigin(env: LettinApiEnv): string {
  const configured = env.INTERNAL_WEB_API_ORIGIN;
  if (e2eLoopback) {
    if (configured && E2E_WEB_ORIGINS.includes(configured)) return configured;
    throw new Error('The Lettin E2E build requires the local Web origin');
  }
  if (configured === undefined) return DEFAULT_WEB_API_ORIGIN;
  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    throw new Error('Lettin INTERNAL_WEB_API_ORIGIN is not a valid URL');
  }
  if (isLocalDevServer() && isLoopbackHostname(url.hostname)) return url.origin;
  const exact = configured.toLowerCase();
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    (exact !== url.origin && exact !== `${url.origin}/`) ||
    !allowedWebApiHosts(env).has(url.hostname)
  ) {
    throw new Error(
      'Lettin INTERNAL_WEB_API_ORIGIN must be an https origin on an allowed Web host'
    );
  }
  return url.origin;
}

export const selectLettinApiOrigin: NonNullable<
  BridgeAppConfig<LettinApiEnv>['apiOrigin']
> = (_request, { env }) => resolveWebApiOrigin(env);

export default defineBridgeAppConfig<LettinApiEnv>({
  apiOrigin: selectLettinApiOrigin,
  webApiOrigin: resolveWebApiOrigin,
  // Production serves Lettin at its own subdomain root and under the
  // tuturuuu.com/lettin mount; every other host gets the bridge's 404.
  // The loopback E2E build also answers its own local address.
  mounts: {
    unknownHost: 'reject',
    ...(e2eLoopback && {
      rootHosts: ['lettin.tuturuuu.com', 'localhost:7833', '127.0.0.1:7833'],
    }),
  },
  // Robots (the app's seo-policy.json allowlist on its canonical host),
  // framing, sniffing, referrer and private caching on every response; only
  // GET/HEAD static files keep their own caching.
  wrapResponse: createRootResponsePolicy({ seo: appRobots }),
});
