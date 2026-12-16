/**
 * Bounded, framework-independent live stack prober shared by the build script
 * (outside Cloudflare) and the roadmap Worker's hourly cron (inside Cloudflare
 * with `global_fetch_strictly_public`).
 *
 * Cost & safety bounds:
 * - Only fixed allowlisted public `/api/build-info` URLs on tuturuuu.com,
 *   *.tuturuuu.com, or ttr.gg are ever fetched; request input never chooses a
 *   URL.
 * - Each unique URL is fetched at most once per run, capped at
 *   MAX_STACK_PROBE_URLS, with a 4 s per-request timeout, concurrency 8,
 *   manual redirects, no retries, and a 16 KiB body read bound.
 * - Never self-fetches the roadmap Worker from inside the Worker.
 */
import { SHARED_APP_ORIGIN } from '../../../utils/src/app-mounts.ts';
import type {
  AppTechStack,
  LiveServingPlatform,
  StackAppLive,
  StackObservation,
} from '../tech-stack.ts';
import { type ProbeFetch, readBounded } from './host-probe.ts';

export const STACK_PROBE_TIMEOUT_MS = 4_000;
export const STACK_PROBE_CONCURRENCY = 8;
export const MAX_STACK_PROBE_URLS = 100;
export const STACK_CANARY_APP = 'learn';
export const STACK_CANARY_URL = 'https://tuturuuu.com/learn/api/build-info';
export const STACK_CANARY_MEMO_MS = 60_000;

const SHA = /^[a-f0-9]{40}$/;
const ALLOWED_PROBE_URL =
  /^https:\/\/(?:[a-z0-9-]+\.)?(?:tuturuuu\.com|ttr\.gg)(?:\/[a-z0-9-]+)?\/api\/build-info$/;

const APP_NAME_ALIASES: Readonly<Record<string, readonly string[]>> = {
  admin: ['admin', 'infrastructure'],
  'docs-app': ['docs-app', 'docs'],
  storefront: ['storefront', 'store'],
};

export type StackProbeTarget = {
  id: string;
  targetUrl: string | null;
  originUrl: string | null;
  self: boolean;
};

/**
 * Derive the bounded allowlist of `/api/build-info` URLs to probe from the
 * checked-in app stack inventory. Only migrating/held web apps are probed;
 * paused and non-web apps stay config-only.
 */
export function stackProbeTargets(
  apps: readonly AppTechStack[]
): StackProbeTarget[] {
  const targets: StackProbeTarget[] = [];
  for (const app of apps) {
    if (app.status === 'paused' || app.status === 'outside') continue;
    if (app.id === 'roadmap') {
      targets.push({
        id: app.id,
        targetUrl: `${app.targetUrl}/api/build-info`,
        originUrl: null,
        self: true,
      });
      continue;
    }
    // Marketing shares tuturuuu.com with Web, so probing tuturuuu.com/api/build-info
    // would measure Web rather than Marketing.
    const rawTarget =
      app.id === 'marketing' ? null : `${app.targetUrl}/api/build-info`;
    const targetUrl =
      rawTarget && ALLOWED_PROBE_URL.test(rawTarget) ? rawTarget : null;
    const rawOrigin =
      app.publicOrigin &&
      app.publicOrigin !== SHARED_APP_ORIGIN &&
      app.publicOrigin !== app.targetUrl
        ? `${app.publicOrigin}/api/build-info`
        : null;
    const originUrl =
      rawOrigin && ALLOWED_PROBE_URL.test(rawOrigin) && rawOrigin !== targetUrl
        ? rawOrigin
        : null;
    if (!targetUrl && !originUrl) continue;
    targets.push({ id: app.id, targetUrl, originUrl, self: false });
  }
  return targets;
}

export type SingleProbeClassification = {
  platform: LiveServingPlatform;
  commit: string | null;
  builtAt: string | null;
  status: number | null;
  gatewayFamily: string | null;
};

function matchesExpectedApp(appName: string, expectedApp: string): boolean {
  const normalized = appName.trim().toLowerCase();
  if (!normalized) return true;
  if (normalized === expectedApp) return true;
  const aliases = APP_NAME_ALIASES[expectedApp];
  return Boolean(aliases?.includes(normalized));
}

function validIso(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

const CF_ACCESS_LOGIN =
  /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com\/cdn-cgi\/access\/login\//i;
const GATEWAY_FAMILY = /^[a-z0-9-]{1,48}$/;

/**
 * Classify one `/api/build-info` response into `{ platform, commit, builtAt }`.
 * Never returns headers, tokens, or unparsed body text.
 */
export function classifyStackBuildInfo(
  status: number,
  headers: Headers,
  body: string,
  expectedApp: string,
  isApexPath: boolean
): SingleProbeClassification {
  const isJson = (headers.get('content-type') ?? '')
    .toLowerCase()
    .includes('json');
  let commit: string | null = null;
  let builtAt: string | null = null;
  let appName: string | null = null;
  if (isJson && body.length > 0) {
    try {
      const parsed = JSON.parse(body) as Record<string, unknown> | null;
      if (parsed && typeof parsed === 'object') {
        const rawCommit = parsed.commitHash ?? parsed.commit;
        if (typeof rawCommit === 'string' && SHA.test(rawCommit)) {
          commit = rawCommit;
        }
        builtAt = validIso(parsed.builtAt);
        if (typeof parsed.appName === 'string' && parsed.appName.trim()) {
          appName = parsed.appName.trim();
        }
      }
    } catch {
      commit = null;
      builtAt = null;
      appName = null;
    }
  }
  const rawFamily = headers.get('x-gateway-family')?.trim() ?? '';
  const gatewayFamily = GATEWAY_FAMILY.test(rawFamily) ? rawFamily : null;
  const isCloudflare =
    (headers.get('server') ?? '').trim().toLowerCase() === 'cloudflare';
  const hasVercel = Boolean(headers.get('x-vercel-id')?.trim());

  // On an apex mount path, a response from Web's gateway family means the app
  // is not mounted on that path yet.
  if (isApexPath && expectedApp !== 'web' && gatewayFamily) {
    return {
      platform: 'unreachable',
      commit: null,
      builtAt: null,
      status,
      gatewayFamily: null,
    };
  }
  if (appName && !matchesExpectedApp(appName, expectedApp)) {
    // Subdomain Workers that proxy /api/build-info to Web still prove they run
    // on Cloudflare Workers, while their own commit remains unverified.
    if (
      !isApexPath &&
      !hasVercel &&
      isCloudflare &&
      status === 200 &&
      appName.toLowerCase() === 'web'
    ) {
      return {
        platform: 'workers',
        commit: null,
        builtAt: null,
        status,
        gatewayFamily: null,
      };
    }
    return {
      platform: 'unreachable',
      commit: null,
      builtAt: null,
      status,
      gatewayFamily: null,
    };
  }
  if (hasVercel) {
    // An unmounted apex path falls through to Web (307 login / 404); do not
    // mislabel an unmounted satellite as running on Vercel from Web's redirect.
    if (isApexPath && expectedApp !== 'web' && status !== 200) {
      return {
        platform: 'unreachable',
        commit: null,
        builtAt: null,
        status,
        gatewayFamily: null,
      };
    }
    return {
      platform: 'vercel',
      commit,
      builtAt,
      status,
      gatewayFamily: null,
    };
  }
  if (status === 200 && isCloudflare && isJson) {
    return {
      platform: 'workers',
      commit,
      builtAt,
      status,
      gatewayFamily: expectedApp === 'web' ? gatewayFamily : null,
    };
  }
  // Workers that gate /api/build-info behind auth (401 with Worker/guard
  // headers), Cloudflare Access (302 to *.cloudflareaccess.com), or a
  // maintenance Worker (503 with x-hive-maintenance) still prove the platform
  // while leaving the deployed commit unverified.
  const workerVersion = headers.get('x-tuturuuu-worker-version')?.trim() ?? '';
  const runtime = headers.get('x-tuturuuu-runtime')?.trim() ?? '';
  const guardReason = headers.get('x-tuturuuu-guard-reason')?.trim() ?? '';
  const gatewayCache = headers.get('x-gateway-cache')?.trim() ?? '';
  const location = headers.get('location')?.trim() ?? '';
  if (
    status === 401 &&
    isCloudflare &&
    (Boolean(workerVersion) ||
      runtime === 'native' ||
      Boolean(guardReason) ||
      gatewayCache === 'MOUNT')
  ) {
    return {
      platform: 'workers',
      commit: null,
      builtAt: null,
      status,
      gatewayFamily: null,
    };
  }
  if (
    status === 302 &&
    isCloudflare &&
    CF_ACCESS_LOGIN.test(location) &&
    (!isApexPath || gatewayCache === 'MOUNT')
  ) {
    return {
      platform: 'workers',
      commit: null,
      builtAt: null,
      status,
      gatewayFamily: null,
    };
  }
  if (
    !isApexPath &&
    status === 503 &&
    isCloudflare &&
    Boolean(headers.get('x-hive-maintenance')?.trim())
  ) {
    return {
      platform: 'workers',
      commit: null,
      builtAt: null,
      status,
      gatewayFamily: null,
    };
  }
  return {
    platform: 'unreachable',
    commit: null,
    builtAt: null,
    status,
    gatewayFamily: null,
  };
}

async function fetchOneBuildInfo(
  fetcher: ProbeFetch,
  url: string,
  expectedApp: string,
  isApexPath: boolean,
  timeoutMs: number
): Promise<SingleProbeClassification> {
  try {
    const response = await fetcher(url, {
      method: 'GET',
      redirect: 'manual',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await readBounded(response).catch(() => '');
    return classifyStackBuildInfo(
      response.status,
      response.headers,
      body,
      expectedApp,
      isApexPath
    );
  } catch {
    return {
      platform: 'unreachable',
      commit: null,
      builtAt: null,
      status: null,
      gatewayFamily: null,
    };
  }
}

export type CommitDistance = {
  commitAt: string | null;
  behindBy: number | null;
};

/**
 * Index commit timestamps and distance from main from an ordered commit list
 * (newest first on main, e.g. from the DO 30-day ledger or build git log).
 */
export function indexCommitLedger(
  facts: readonly { sha: string; at: string }[],
  mainSha: string | null
): Map<string, CommitDistance> {
  const ordered = [
    ...new Map(facts.map((fact) => [fact.sha, fact])).values(),
  ].sort(
    (a, b) => Date.parse(b.at) - Date.parse(a.at) || a.sha.localeCompare(b.sha)
  );
  const mainIndex = mainSha
    ? ordered.findIndex((fact) => fact.sha === mainSha)
    : -1;
  const map = new Map<string, CommitDistance>();
  for (let i = 0; i < ordered.length; i += 1) {
    const fact = ordered[i]!;
    const commitAt = validIso(fact.at);
    const behindBy = mainIndex >= 0 && i >= mainIndex ? i - mainIndex : null;
    map.set(fact.sha, { commitAt, behindBy });
  }
  return map;
}

export type ProbeStackOptions = {
  fetcher: ProbeFetch;
  now: number;
  source: 'build' | 'runtime';
  main: { sha: string; at: string } | null;
  /** This Worker's own commit SHA; avoids self-fetching inside the Worker. */
  selfCommit?: string | null;
  /** This Worker's own build timestamp. */
  selfBuiltAt?: string | null;
  /** Skip HTTP fetch for `roadmap` (true inside the Worker, false in CI build). */
  skipSelfFetch?: boolean;
  /** Pre-indexed commit dates/distances (zero network calls). */
  knownCommits?: ReadonlyMap<string, CommitDistance>;
  /** Build-time fallback resolver (git/GitHub); omitted in Worker runtime. */
  resolveCommit?: (sha: string) => Promise<CommitDistance | null>;
  timeoutMs?: number;
  concurrency?: number;
  maxUrls?: number;
};

/**
 * Probe every app in `apps` under a strict per-URL and total-URL budget.
 * Never retries failed requests and never fans out per page view.
 */
export async function probeStack(
  apps: readonly AppTechStack[],
  options: ProbeStackOptions
): Promise<StackObservation> {
  const {
    fetcher,
    now,
    source,
    main,
    selfCommit = null,
    selfBuiltAt = null,
    skipSelfFetch = source === 'runtime',
    knownCommits = new Map<string, CommitDistance>(),
    resolveCommit,
    timeoutMs = STACK_PROBE_TIMEOUT_MS,
    concurrency = STACK_PROBE_CONCURRENCY,
    maxUrls = MAX_STACK_PROBE_URLS,
  } = options;

  const targets = stackProbeTargets(apps);
  const probedUrls = new Set<string>();
  let budgetUsed = 0;

  const fetchBounded = async (
    url: string,
    appId: string,
    isApexPath: boolean
  ): Promise<SingleProbeClassification | null> => {
    if (probedUrls.has(url) || budgetUsed >= maxUrls) return null;
    probedUrls.add(url);
    budgetUsed += 1;
    return fetchOneBuildInfo(fetcher, url, appId, isApexPath, timeoutMs);
  };

  const results: StackAppLive[] = new Array(targets.length);
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, targets.length) },
    async () => {
      while (cursor < targets.length) {
        const idx = cursor++;
        const target = targets[idx]!;
        if (target.self && skipSelfFetch) {
          const validSelf =
            selfCommit && SHA.test(selfCommit) ? selfCommit : null;
          results[idx] = {
            id: target.id,
            platform: 'workers',
            commit: validSelf,
            commitAt: null,
            builtAt: validIso(selfBuiltAt),
            behindBy: null,
            endpoint: 'self',
          };
          continue;
        }
        let chosen: SingleProbeClassification = {
          platform: 'unreachable',
          commit: null,
          builtAt: null,
          status: null,
          gatewayFamily: null,
        };
        let endpoint: StackAppLive['endpoint'] = 'none';
        let targetStatus: number | null = null;
        if (target.targetUrl) {
          const res = await fetchBounded(target.targetUrl, target.id, true);
          if (res) {
            targetStatus = res.status;
            chosen = res;
            endpoint = res.platform === 'unreachable' ? 'none' : 'target';
          }
        }
        if (
          target.originUrl &&
          (chosen.platform === 'unreachable' || chosen.commit === null)
        ) {
          const originRes = await fetchBounded(
            target.originUrl,
            target.id,
            false
          );
          if (originRes) {
            if (chosen.platform === 'unreachable') {
              chosen = originRes;
              endpoint =
                originRes.platform === 'unreachable' ? 'none' : 'origin';
            } else if (
              originRes.platform === chosen.platform &&
              originRes.commit !== null
            ) {
              // Target mount answered cleanly (e.g. 401 auth-gated Worker);
              // borrow commit/builtAt from the subdomain while keeping
              // endpoint='target' so healthy auth-gated mounts never flag as broken.
              chosen = {
                ...chosen,
                commit: originRes.commit,
                builtAt: originRes.builtAt ?? chosen.builtAt,
              };
            }
          }
        }
        results[idx] = {
          id: target.id,
          platform: chosen.platform,
          commit: chosen.commit,
          commitAt: null,
          builtAt: chosen.builtAt,
          behindBy: null,
          endpoint,
          ...(endpoint !== 'target' && targetStatus !== null
            ? { targetStatus }
            : {}),
          ...(chosen.gatewayFamily
            ? { gatewayFamily: chosen.gatewayFamily }
            : {}),
        };
      }
    }
  );
  await Promise.all(workers);

  const distances = new Map<string, CommitDistance>(knownCommits);
  if (main) {
    distances.set(main.sha, { commitAt: main.at, behindBy: 0 });
  }
  if (resolveCommit) {
    const unresolved = [
      ...new Set(
        results
          .map((item) => item.commit)
          .filter((sha): sha is string => Boolean(sha && !distances.has(sha)))
      ),
    ];
    for (const sha of unresolved) {
      const resolved = await resolveCommit(sha).catch(() => null);
      if (resolved) distances.set(sha, resolved);
    }
  }

  for (const item of results) {
    if (!item.commit) continue;
    const distance = distances.get(item.commit);
    if (distance) {
      item.commitAt = distance.commitAt;
      item.behindBy = distance.behindBy;
    }
  }

  results.sort((a, b) => a.id.localeCompare(b.id));
  return {
    schema: 1,
    checkedAt: new Date(now).toISOString(),
    mode: 'probed',
    source,
    main,
    apps: results,
  };
}

export const STACK_PATH = '/roadmap/api/stack';
export const STACK_CANARY_PATH = '/roadmap/api/stack/probe-canary';

export function isStackPath(pathname: string) {
  return pathname === STACK_PATH;
}

export function isStackCanaryPath(pathname: string) {
  return pathname === STACK_CANARY_PATH;
}

type CanaryPayload = {
  app: string;
  platform: LiveServingPlatform;
  commit: string | null;
  checkedAt: string;
};

let canaryMemo: { at: number; payload: Promise<CanaryPayload> } | null = null;

/**
 * Single-URL, 60-second-memoized same-zone canary probe for 0% staged Worker
 * acceptance: proves `global_fetch_strictly_public` routes same-zone fetches
 * through Cloudflare Workers Routes rather than falling back to the zone
 * origin. Returns 200 only when the canary answers from Workers; 502 otherwise.
 */
export async function stackCanaryResponse(
  method: string,
  fetcher: ProbeFetch,
  now = Date.now()
): Promise<Response> {
  const headers = {
    'cache-control': 'no-store, max-age=0',
    'content-type': 'application/json; charset=utf-8',
    'x-content-type-options': 'nosniff',
  };
  if (method !== 'GET' && method !== 'HEAD') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { ...headers, allow: 'GET, HEAD' },
    });
  }
  if (!canaryMemo || now - canaryMemo.at > STACK_CANARY_MEMO_MS) {
    const payload = fetchOneBuildInfo(
      fetcher,
      STACK_CANARY_URL,
      STACK_CANARY_APP,
      true,
      STACK_PROBE_TIMEOUT_MS
    ).then((result) => ({
      app: STACK_CANARY_APP,
      platform: result.platform,
      commit: result.commit,
      checkedAt: new Date(now).toISOString(),
    }));
    canaryMemo = { at: now, payload };
    payload.then(
      (result) => {
        // Do not pin a transient failure in isolate memory for 60 s.
        if (result.platform !== 'workers') canaryMemo = null;
      },
      () => {
        canaryMemo = null;
      }
    );
  }
  const payload = await canaryMemo.payload;
  return new Response(method === 'HEAD' ? null : JSON.stringify(payload), {
    status: payload.platform === 'workers' ? 200 : 502,
    headers,
  });
}

export function resetStackCanaryMemo() {
  canaryMemo = null;
}
