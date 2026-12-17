// App-owned start-bridge Worker options for workspace: the codemod created this
// file and never overwrites it. See "Worker options" in
// apps/docs/build/devops/start-bridge-codemod.mdx.
import {
  appRobots,
  createRootResponsePolicy,
} from '@tuturuuu/start-bridge/response-policy';
import {
  type BridgeAppConfig,
  defineBridgeAppConfig,
} from '@tuturuuu/start-bridge/start/app-config';

/** Required production Web origin and staging fallback. */
export const DEFAULT_WEB_API_ORIGIN = 'https://tuturuuu.com';

/**
 * Hosts that run Web's `proxy.ts`. Workspace forwards every unowned `/api/*`
 * request to one of them and relies on that proxy for the API cost guard and
 * the CSRF check, so a forward target outside this list is refused.
 */
export const WEB_API_HOSTS = [
  'tuturuuu.com',
  'web.tutur3u.com',
  'web-api.tuturuuu.com',
] as const;

/** `TUTURUUU_WEB_API_HOSTS` entries must be exact, dotted DNS hostnames. */
const HOSTNAME =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;

export interface WorkspaceApiEnv {
  /** Central Web origin for `/api/*`; unset keeps `DEFAULT_WEB_API_ORIGIN`. */
  INTERNAL_WEB_API_ORIGIN?: string;
  /**
   * Comma-separated exact hostnames of extra Web deployments (a staging Web
   * Worker or a local Web dev host) that `INTERNAL_WEB_API_ORIGIN` may name,
   * on top of `WEB_API_HOSTS`. Never derived from a request.
   */
  TUTURUUU_WEB_API_HOSTS?: string;
}

function allowedWebApiHosts(env: WorkspaceApiEnv) {
  const extra = (env.TUTURUUU_WEB_API_HOSTS ?? '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter((host) => HOSTNAME.test(host));
  return new Set<string>([...WEB_API_HOSTS, ...extra]);
}

/**
 * The one Web origin every Worker read of `INTERNAL_WEB_API_ORIGIN` resolves
 * through: the `/api/*` forward, the proxy rewrite allowlist and the startup
 * gate in `cloudflare/worker.ts`. Production pins the exact Web origin.
 * Outside production, unset keeps the production Web origin and a
 * set value must be exactly an `https` origin (no credentials, port, path,
 * query, fragment or surrounding text) on an allowed Web host. Anything else,
 * including a blank value, throws, so the request fails closed with the
 * bridge's generic 500 instead of reaching a host that does not run Web's
 * API guard.
 */
export function resolveWebApiOrigin(env: WorkspaceApiEnv): string {
  // The native profile is compiled into the Worker. Runtime bindings cannot
  // expand the production allowlist, even for credentialed SSR/RSC reads.
  if (import.meta.env?.VITE_WORKSPACE_NATIVE_PROFILE === 'production')
    return DEFAULT_WEB_API_ORIGIN;
  const configured = env.INTERNAL_WEB_API_ORIGIN;
  if (configured === undefined) return DEFAULT_WEB_API_ORIGIN;
  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    throw new Error('Workspace INTERNAL_WEB_API_ORIGIN is not a valid URL');
  }
  // `URL` drops a default port, an empty query or fragment and surrounding
  // whitespace; the serialized origin must be the whole value.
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
  )
    throw new Error(
      'Workspace INTERNAL_WEB_API_ORIGIN must be an https origin on an allowed Web host'
    );
  return url.origin;
}

export const selectWorkspaceApiOrigin: NonNullable<
  BridgeAppConfig<WorkspaceApiEnv>['apiOrigin']
> = (_request, { env }) => resolveWebApiOrigin(env);

export default defineBridgeAppConfig<WorkspaceApiEnv>({
  apiOrigin: selectWorkspaceApiOrigin,
  webApiOrigin: resolveWebApiOrigin,
  // Production serves Workspace at its own subdomain root and under the
  // tuturuuu.com/workspace mount; every other host gets the bridge's 404.
  // Mount isolation scopes Workspace's own cookies to Path=/workspace and
  // strips foreign apex cookies before app code runs.
  mounts: {
    unknownHost: 'reject',
    isolation: {
      ownedCookies: [
        'NEXT_LOCALE',
        'sidebar-collapsed',
        'sidebar-behavior',
        'sidebar-behavior-updated-at',
        'sidebar-size',
        'main-content-size',
        'ws-setup-attempted',
      ],
    },
    proxyAllMountedPaths: true,
  },
  // Robots (the app's seo-policy.json allowlist on its canonical host),
  // framing, sniffing, referrer and private caching on every response; only
  // GET/HEAD static files keep their own caching.
  wrapResponse: createRootResponsePolicy({ seo: appRobots }),
});
