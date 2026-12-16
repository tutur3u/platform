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
import {
  classifyStackBuildInfo,
  type SingleProbeClassification,
  validIso,
} from './stack-probe-classify.ts';

export { classifyStackBuildInfo, type SingleProbeClassification };

/** A Worker's fetch sends no User-Agent, and Web's API answers 400 without one. */
const STACK_PROBE_USER_AGENT = 'tuturuuu-roadmap/1.0';
export const STACK_PROBE_TIMEOUT_MS = 4_000;
export const STACK_PROBE_CONCURRENCY = 8;
export const MAX_STACK_PROBE_URLS = 100;
export const STACK_CANARY_APP = 'learn';
export const STACK_CANARY_URL = 'https://tuturuuu.com/learn/api/build-info';
export const STACK_CANARY_MEMO_MS = 60_000;

const SHA = /^[a-f0-9]{40}$/;
const ALLOWED_PROBE_URL =
  /^https:\/\/(?:(?:[a-z0-9-]+\.)?(?:tuturuuu\.com|ttr\.gg)(?:\/[a-z0-9-]+)?\/api\/build-info|tuturuuu\.com\/)$/;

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
    // Marketing is served at the apex root through GATEWAY_MARKETING_GROUPS, so
    // the apex root counts as its target while its subdomain supplies commit info.
    // Mind and Hive consolidate into tuturuuu-worlds on /worlds, so all three
    // probe /worlds/api/build-info and drop dead subdomain origins.
    const isWorldsSurface = app.servedByWorker === 'tuturuuu-worlds';
    const rawTarget =
      app.id === 'marketing'
        ? `${SHARED_APP_ORIGIN}/`
        : isWorldsSurface
          ? `${SHARED_APP_ORIGIN}/worlds/api/build-info`
          : `${app.targetUrl}/api/build-info`;
    const targetUrl =
      rawTarget && ALLOWED_PROBE_URL.test(rawTarget) ? rawTarget : null;
    const rawOrigin =
      !isWorldsSurface &&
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

type RawProbeResult = {
  status: number;
  headers: Headers;
  body: string;
};

async function fetchRawProbe(
  fetcher: ProbeFetch,
  url: string,
  timeoutMs: number
): Promise<RawProbeResult | null> {
  const isApexRoot = url === `${SHARED_APP_ORIGIN}/`;
  try {
    const response = await fetcher(url, {
      method: isApexRoot ? 'HEAD' : 'GET',
      redirect: 'manual',
      headers: {
        'user-agent': STACK_PROBE_USER_AGENT,
        ...(isApexRoot ? {} : { accept: 'application/json' }),
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = isApexRoot ? '' : await readBounded(response).catch(() => '');
    return {
      status: response.status,
      headers: response.headers,
      body,
    };
  } catch {
    return null;
  }
}

async function fetchOneBuildInfo(
  fetcher: ProbeFetch,
  url: string,
  expectedApp: string,
  isApexPath: boolean,
  timeoutMs: number
): Promise<SingleProbeClassification> {
  const raw = await fetchRawProbe(fetcher, url, timeoutMs);
  if (!raw) {
    return {
      platform: 'unreachable',
      commit: null,
      builtAt: null,
      status: null,
      gatewayFamily: null,
    };
  }
  return classifyStackBuildInfo(
    raw.status,
    raw.headers,
    raw.body,
    expectedApp,
    isApexPath
  );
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
  const rawCache = new Map<string, Promise<RawProbeResult | null>>();
  let budgetUsed = 0;

  const fetchBounded = async (
    url: string,
    appId: string
  ): Promise<SingleProbeClassification | null> => {
    let pending = rawCache.get(url);
    if (!pending) {
      if (budgetUsed >= maxUrls) return null;
      budgetUsed += 1;
      pending = fetchRawProbe(fetcher, url, timeoutMs);
      rawCache.set(url, pending);
    }
    const raw = await pending;
    if (!raw) {
      return {
        platform: 'unreachable',
        commit: null,
        builtAt: null,
        status: null,
        gatewayFamily: null,
      };
    }
    const isApexPath = new URL(url).origin === SHARED_APP_ORIGIN;
    return classifyStackBuildInfo(
      raw.status,
      raw.headers,
      raw.body,
      appId,
      isApexPath
    );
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
          const res = await fetchBounded(target.targetUrl, target.id);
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
          const originRes = await fetchBounded(target.originUrl, target.id);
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
