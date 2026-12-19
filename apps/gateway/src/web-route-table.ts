import { splitLocale } from './manifest';
import type { WebFamilyTarget } from './web-family';
import routeTableJson from './web-routes.generated.json';
import type { Env, ServiceBinding } from './worker';

/**
 * Route table for the apps/web vinext family Workers, generated from the app
 * route entries by apps/web/cloudflare/vinext/gateway-routes.ts.
 */
export interface WebRouteTable {
  fallback: string;
  families: { id: string; binding: string; assetPrefix: string }[];
  routes: {
    family: string;
    localized: boolean;
    pattern: string;
    /** Start routes: the family that serves the path when Start does not. */
    previous?: string;
    /** Start routes: the phase GATEWAY_WEB_START_PHASES must list. */
    phase?: string;
  }[];
}

/**
 * The TanStack Start Worker's family id. Its route entries are claimed from a
 * vinext family by a phase (apps/web/cloudflare/start-phases.json) and keep
 * that family as `previous`.
 */
export const START_FAMILY = 'start';

/** The route entry fields that decide which Worker serves a path. */
export interface RouteOwner {
  family: string;
  previous?: string;
  phase?: string;
}

export const webRouteTable = routeTableJson as WebRouteTable;

type Segment =
  | { kind: 'static'; value: string }
  | { kind: 'dynamic' }
  | { kind: 'catchAll'; optional: boolean };

/** Specificity of a matched segment, as in Next.js route precedence. */
const RANK = { static: 3, dynamic: 2, catchAll: 1, optionalCatchAll: 0 };

interface CompiledRoute {
  owner: RouteOwner;
  localized: boolean;
  segments: Segment[];
}

function compile(pattern: string): Segment[] {
  return pattern
    .split('/')
    .filter(Boolean)
    .map((part): Segment => {
      if (/^\[\[\.\.\.[^\]]+\]\]$/u.test(part)) {
        return { kind: 'catchAll', optional: true };
      }
      if (/^\[\.\.\.[^\]]+\]$/u.test(part)) {
        return { kind: 'catchAll', optional: false };
      }
      if (/^\[[^\]]+\]$/u.test(part)) return { kind: 'dynamic' };
      return { kind: 'static', value: part.toLowerCase() };
    });
}

const compiled = new WeakMap<WebRouteTable, CompiledRoute[]>();

function compiledRoutes(table: WebRouteTable) {
  let routes = compiled.get(table);
  if (!routes) {
    routes = table.routes.map((route) => ({
      owner: {
        family: route.family,
        ...(route.previous === undefined ? {} : { previous: route.previous }),
        ...(route.phase === undefined ? {} : { phase: route.phase }),
      },
      localized: route.localized,
      segments: compile(route.pattern),
    }));
    compiled.set(table, routes);
  }
  return routes;
}

/** Per-segment ranks when `segments` matches `parts`, or null. */
function matchRanks(segments: Segment[], parts: string[]): number[] | null {
  // Without a trailing catch-all, a route matches only paths of its own
  // length. Most of the table fails this check, so skip it before any work.
  if (
    segments[segments.length - 1]?.kind !== 'catchAll' &&
    segments.length !== parts.length
  ) {
    return null;
  }
  const ranks: number[] = [];
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index] as Segment;
    if (segment.kind === 'catchAll') {
      if (index !== segments.length - 1) return null;
      const rest = parts.length - index;
      if (rest < (segment.optional ? 0 : 1)) return null;
      ranks.push(segment.optional ? RANK.optionalCatchAll : RANK.catchAll);
      return ranks;
    }
    const part = parts[index];
    if (part === undefined) return null;
    if (segment.kind === 'static') {
      if (part.toLowerCase() !== segment.value) return null;
      ranks.push(RANK.static);
    } else {
      ranks.push(RANK.dynamic);
    }
  }
  return ranks.length === parts.length ? ranks : null;
}

/**
 * Static files under the root `/media/` public directory, which workspace
 * routes such as `/[wsId]/[[...rest]]` would otherwise claim. They go to the
 * homepage family, whose pages reference them. This check runs before route
 * matching. Only file-shaped paths with a static asset extension match, and
 * every segment uses plain file-name characters: no percent-encoding and no
 * `.` or `..` segments. `/media` itself and other paths keep their routes.
 */
export const PUBLIC_MEDIA_FAMILY = 'public-auth';
const PUBLIC_MEDIA_PATH =
  /^\/media\/(?:[a-z0-9_-][a-z0-9._-]*\/)*[a-z0-9_-][a-z0-9._-]*\.(?:woff2?|png|jpe?g|webp|svg|ico|gif|avif)$/u;

function moreSpecific(a: number[], b: number[]) {
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const left = a[index] ?? -1;
    const right = b[index] ?? -1;
    if (left !== right) return left > right;
  }
  return false;
}

/** Decode only unreserved bytes, so a match cannot introduce separators. */
function decodeUnreserved(part: string) {
  return part.replace(/%([0-9a-f]{2})/giu, (escape, hex: string) => {
    const char = String.fromCharCode(Number.parseInt(hex, 16));
    return /^[a-zA-Z0-9._~-]$/u.test(char) ? char : escape;
  });
}

/**
 * The family that owns `pathname`: its asset prefix, a root `/media/` static
 * file's family (see PUBLIC_MEDIA_FAMILY), else the most specific
 * route pattern (static over dynamic over catch-all, with or without a
 * leading locale for localized routes), else the fallback family. Framework
 * endpoints, doubled slashes and backslashes go to the fallback, whose build
 * owns none of the other families' routes. Null for assets no vinext family
 * builds: unprefixed `/_next/static/*` (emitted only by pages rendered
 * elsewhere) and another builder's `/_f/<id>/*`, which keep their own route.
 */
export function routeFamily(
  pathname: string,
  locales: string[],
  table: WebRouteTable = webRouteTable
): string | null {
  return routeOwner(pathname, locales, table)?.family ?? null;
}

/**
 * routeFamily with the matched Start route's `previous` family and phase.
 * Asset-prefix, framework, media and fallback answers carry only a family.
 */
export function routeOwner(
  pathname: string,
  locales: string[],
  table: WebRouteTable = webRouteTable
): RouteOwner | null {
  const lowered = pathname.toLowerCase();
  for (const family of table.families) {
    if (lowered.startsWith(`${family.assetPrefix.toLowerCase()}/`)) {
      return { family: family.id };
    }
  }
  if (lowered.startsWith('/_next/static/') || lowered.startsWith('/_f/')) {
    return null;
  }
  if (/^\/_(?:next|vinext)\//u.test(lowered) || /\/\/|\\/u.test(pathname)) {
    return { family: table.fallback };
  }
  if (
    PUBLIC_MEDIA_PATH.test(lowered) &&
    table.families.some((family) => family.id === PUBLIC_MEDIA_FAMILY)
  ) {
    return { family: PUBLIC_MEDIA_FAMILY };
  }
  const parts = pathname.split('/').filter(Boolean).map(decodeUnreserved);
  const split = splitLocale(pathname, locales);
  const localizedParts = split.locale ? parts.slice(1) : parts;
  let best: { owner: RouteOwner; ranks: number[] } | null = null;
  for (const route of compiledRoutes(table)) {
    const candidate = route.localized && split.locale ? localizedParts : parts;
    const ranks = matchRanks(route.segments, candidate);
    if (ranks && (!best || moreSpecific(ranks, best.ranks))) {
      best = { owner: route.owner, ranks };
    }
  }
  return best?.owner ?? { family: table.fallback };
}

function listed(value: string | undefined) {
  return new Set(
    (value ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean)
  );
}

function flaggedFamilies(env: Env) {
  return listed(env.GATEWAY_WEB_FAMILIES);
}

function familyBinding(
  env: Env,
  table: WebRouteTable,
  id: string
): ServiceBinding | null {
  const family = table.families.find((candidate) => candidate.id === id);
  const binding = family
    ? (env as unknown as Record<string, unknown>)[family.binding]
    : undefined;
  return binding &&
    typeof (binding as Partial<ServiceBinding>).fetch === 'function'
    ? (binding as ServiceBinding)
    : null;
}

/**
 * The family that serves a matched route. A Start route is served by Start
 * only while `start` is flagged, WEB_FAMILY_START is bound and its phase is
 * listed in GATEWAY_WEB_START_PHASES; otherwise its `previous` family owns
 * it, exactly as before the phase claimed it. Removing a phase id from that
 * variable is the per-phase rollback: no family is dropped and no Worker
 * version is restored. Start assets (no phase) need only the flag and binding.
 */
export function servingFamily(
  owner: RouteOwner,
  env: Env,
  table: WebRouteTable = webRouteTable
): string | null {
  if (owner.family !== START_FAMILY) return owner.family;
  const serves =
    flaggedFamilies(env).has(START_FAMILY) &&
    familyBinding(env, table, START_FAMILY) !== null &&
    (owner.phase === undefined ||
      listed(env.GATEWAY_WEB_START_PHASES).has(owner.phase));
  if (serves) return START_FAMILY;
  return owner.previous ?? null;
}

/**
 * The vinext family Worker for a PUBLIC_HOST request, or null when that
 * family is not flagged in GATEWAY_WEB_FAMILIES or not bound. The family
 * receives the path unchanged: it serves its client assets under its asset
 * prefix itself.
 */
export function vinextFamilyTarget(
  request: Request,
  env: Env,
  locales: string[],
  table: WebRouteTable = webRouteTable
): WebFamilyTarget | null {
  const url = new URL(request.url);
  if (!env.PUBLIC_HOST || url.host !== env.PUBLIC_HOST) return null;
  const owner = routeOwner(url.pathname, locales, table);
  const id = owner ? servingFamily(owner, env, table) : null;
  if (id === null || !flaggedFamilies(env).has(id)) return null;
  const binding = familyBinding(env, table, id);
  if (!binding) return null;
  return { id, binding, path: url.pathname };
}

/**
 * The fallback family (web-rest) for a PUBLIC_HOST request no flagged family
 * claimed: an unprefixed `/_next/static/*`, another builder's `/_f/<id>/*`, or
 * a path whose own family is unflagged or unbound. Its binding alone admits it
 * (the GATEWAY_WEB_FAMILIES flag does not), and null means the gateway fails
 * closed: there is no HTTP origin behind the families.
 */
export function webFallbackTarget(
  request: Request,
  env: Env,
  table: WebRouteTable = webRouteTable
): WebFamilyTarget | null {
  const url = new URL(request.url);
  if (!env.PUBLIC_HOST || url.host !== env.PUBLIC_HOST) return null;
  const family = table.families.find(
    (candidate) => candidate.id === table.fallback
  );
  const binding = family
    ? (env as unknown as Record<string, unknown>)[family.binding]
    : undefined;
  if (
    !family ||
    !binding ||
    typeof (binding as Partial<ServiceBinding>).fetch !== 'function'
  ) {
    return null;
  }
  return {
    id: family.id,
    binding: binding as ServiceBinding,
    path: url.pathname,
  };
}
