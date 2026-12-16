export type TechStack = {
  framework: 'next' | 'start' | 'other';
  bundler: 'next' | 'vitePlus' | 'vitePlusVoid' | 'vite' | 'other';
  hosting: 'vercel' | 'openNext' | 'nativeWorker' | null;
  deployCli: 'cf' | 'wrangler' | null;
  url: string | null;
};

export type AppTechStack = {
  id: string;
  current: TechStack;
  /** Public subdomain or special host origin (e.g. https://ttr.gg), when any. */
  publicOrigin?: string | null;
} & (
  | { status: 'paused' | 'outside'; targetUrl?: never }
  | { status: 'held' | 'candidate' | 'cutOver'; targetUrl: string }
);

export const TARGET_TECH_STACK = {
  framework: 'start',
  bundler: 'vitePlusVoid',
  hosting: 'nativeWorker',
  deployCli: 'cf',
} satisfies Omit<TechStack, 'url'>;

export type LiveServingPlatform = 'workers' | 'vercel' | 'unreachable';

export type StackAppEndpoint = 'target' | 'origin' | 'self' | 'none';

export type StackAppLive = {
  id: string;
  platform: LiveServingPlatform;
  commit: string | null;
  /** Committer timestamp on main when resolved from git or the commit ledger. */
  commitAt: string | null;
  /** Build timestamp reported by /api/build-info when present. */
  builtAt: string | null;
  /** Commits on main ahead of the deployed commit when known. */
  behindBy: number | null;
  /** Which endpoint produced this observation. */
  endpoint: StackAppEndpoint;
  /** HTTP status from the target URL when it failed (e.g. 404 on broken mount). */
  targetStatus?: number | null;
  /** Gateway family header (`x-gateway-family`) identifying OpenNext web families. */
  gatewayFamily?: string | null;
};

export type StackObservation = {
  schema: 1;
  checkedAt: string | null;
  mode: 'probed' | 'offline' | 'missing';
  source: 'build' | 'runtime';
  main: { sha: string; at: string } | null;
  apps: StackAppLive[];
};

/** Hourly cron refreshes the observation; beyond 3 h it counts as stale. */
export const STACK_OBSERVATION_MAX_AGE_MS = 3 * 60 * 60 * 1000;
/** Flag any live commit whose commit/build timestamp lags main by over 24 h. */
export const STALE_COMMIT_LAG_MS = 24 * 60 * 60 * 1000;
/** Maximum age a build-time stack snapshot may predate the build embedding it. */
export const STACK_SNAPSHOT_BUILD_MAX_AGE_MS = 60 * 60 * 1000;
const FUTURE_SKEW_MS = 10 * 60 * 1000;

const SHA = /^[a-f0-9]{40}$/;
const APP_ID = /^[a-z][a-z0-9-]{0,63}$/;
const PLATFORMS = new Set<LiveServingPlatform>([
  'workers',
  'vercel',
  'unreachable',
]);
const ENDPOINTS = new Set<StackAppEndpoint>([
  'target',
  'origin',
  'self',
  'none',
]);

function validIso(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function missingStackObservation(): StackObservation {
  return {
    schema: 1,
    checkedAt: null,
    mode: 'missing',
    source: 'build',
    main: null,
    apps: [],
  };
}

/** Validate a build or runtime stack observation; malformed input is missing. */
export function parseStackObservation(value: unknown): StackObservation {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return missingStackObservation();
  const raw = value as Partial<StackObservation>;
  const checkedAt = validIso(raw.checkedAt);
  if (
    raw.schema !== 1 ||
    !checkedAt ||
    (raw.mode !== 'probed' && raw.mode !== 'offline') ||
    (raw.source !== 'build' && raw.source !== 'runtime')
  ) {
    return missingStackObservation();
  }
  let main: StackObservation['main'] = null;
  if (raw.main && typeof raw.main === 'object') {
    const sha = typeof raw.main.sha === 'string' ? raw.main.sha : '';
    const at = validIso(raw.main.at);
    if (SHA.test(sha) && at) main = { sha, at };
  }
  const apps: StackAppLive[] = [];
  const seen = new Set<string>();
  if (Array.isArray(raw.apps)) {
    for (const item of raw.apps.slice(0, 128)) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as Partial<StackAppLive>;
      if (
        typeof entry.id !== 'string' ||
        !APP_ID.test(entry.id) ||
        seen.has(entry.id) ||
        !PLATFORMS.has(entry.platform as LiveServingPlatform)
      )
        continue;
      seen.add(entry.id);
      const commit =
        typeof entry.commit === 'string' && SHA.test(entry.commit)
          ? entry.commit
          : null;
      const commitAt = commit ? validIso(entry.commitAt) : null;
      const builtAt = validIso(entry.builtAt);
      const behindBy =
        commit &&
        typeof entry.behindBy === 'number' &&
        Number.isInteger(entry.behindBy) &&
        entry.behindBy >= 0
          ? entry.behindBy
          : null;
      const endpoint = ENDPOINTS.has(entry.endpoint as StackAppEndpoint)
        ? (entry.endpoint as StackAppEndpoint)
        : 'none';
      const targetStatus =
        typeof entry.targetStatus === 'number' &&
        Number.isInteger(entry.targetStatus) &&
        entry.targetStatus >= 100 &&
        entry.targetStatus <= 599
          ? entry.targetStatus
          : null;
      const gatewayFamily =
        typeof entry.gatewayFamily === 'string' &&
        /^[a-z0-9-]{1,48}$/.test(entry.gatewayFamily)
          ? entry.gatewayFamily
          : null;
      apps.push({
        id: entry.id,
        platform: entry.platform as LiveServingPlatform,
        commit,
        commitAt,
        builtAt,
        behindBy,
        endpoint,
        ...(targetStatus !== null ? { targetStatus } : {}),
        ...(gatewayFamily !== null ? { gatewayFamily } : {}),
      });
    }
  }
  return {
    schema: 1,
    checkedAt,
    mode: raw.mode,
    source: raw.source,
    main,
    apps,
  };
}

/** Reject an old `.generated/stack-live.json` file left behind before a build. */
export function stackSnapshotForBuild(
  value: unknown,
  buildTime: number
): StackObservation | null {
  const parsed = parseStackObservation(value);
  if (!parsed.checkedAt) return null;
  const age = buildTime - Date.parse(parsed.checkedAt);
  return age >= -60_000 && age <= STACK_SNAPSHOT_BUILD_MAX_AGE_MS
    ? parsed
    : null;
}

export type StackObservationState =
  | { kind: 'fresh'; observation: StackObservation; ageMs: number }
  | { kind: 'stale'; observation: StackObservation; ageMs: number }
  | { kind: 'unverified'; observation: null; ageMs: null };

/**
 * Pick the fresher valid probed observation between the build-time snapshot
 * and the Worker's hourly runtime snapshot. Anything older than the freshness
 * window returns `stale`, so rows never display as live verified.
 */
export function selectStackObservation(
  buildObs: StackObservation | null | undefined,
  runtimeObs: StackObservation | null | undefined,
  now: number
): StackObservationState {
  const candidates = [buildObs, runtimeObs].filter(
    (item): item is StackObservation => {
      if (
        !item ||
        item.mode !== 'probed' ||
        !item.checkedAt ||
        !Array.isArray(item.apps)
      )
        return false;
      const at = Date.parse(item.checkedAt);
      return Number.isFinite(at) && at <= now + FUTURE_SKEW_MS;
    }
  );
  if (!candidates.length) {
    return { kind: 'unverified', observation: null, ageMs: null };
  }
  candidates.sort((a, b) => {
    const diff =
      Date.parse(b.checkedAt as string) - Date.parse(a.checkedAt as string);
    if (diff !== 0) return diff;
    return a.source === 'runtime' ? -1 : b.source === 'runtime' ? 1 : 0;
  });
  const chosen = candidates[0] as StackObservation;
  const ageMs = Math.max(0, now - Date.parse(chosen.checkedAt as string));
  return ageMs <= STACK_OBSERVATION_MAX_AGE_MS
    ? { kind: 'fresh', observation: chosen, ageMs }
    : { kind: 'stale', observation: chosen, ageMs };
}

export type StackDisagreementKind =
  | 'config_cutover_live_vercel'
  | 'config_cutover_target_broken'
  | 'config_cutover_unreachable'
  | 'config_worker_live_vercel'
  | 'config_vercel_live_worker'
  | 'commit_lag_over_24h';

export type AppLiveState =
  | {
      kind: 'live_verified';
      platform: 'workers' | 'vercel';
      commit: string | null;
      behindBy: number | null;
      lagMs: number | null;
      behindMain: boolean;
      staleOver24h: boolean;
      endpoint: StackAppEndpoint;
      targetStatus: number | null;
      gatewayFamily: string | null;
    }
  | {
      kind: 'unreachable';
      endpoint: StackAppEndpoint;
      targetStatus: number | null;
    }
  | {
      kind: 'config_only';
    };

export type AssessedAppStack = {
  app: AppTechStack;
  live: AppLiveState;
  disagreements: StackDisagreementKind[];
};

/** Compare one app's checked-in config claim against the current live state. */
export function assessAppStack(
  app: AppTechStack,
  state: StackObservationState
): AssessedAppStack {
  if (state.kind !== 'fresh') {
    return { app, live: { kind: 'config_only' }, disagreements: [] };
  }
  const entry = state.observation.apps.find((item) => item.id === app.id);
  if (!entry) {
    return { app, live: { kind: 'config_only' }, disagreements: [] };
  }
  const disagreements: StackDisagreementKind[] = [];
  if (entry.platform === 'unreachable') {
    if (app.status === 'cutOver') {
      disagreements.push('config_cutover_unreachable');
    }
    return {
      app,
      live: {
        kind: 'unreachable',
        endpoint: entry.endpoint,
        targetStatus: entry.targetStatus ?? null,
      },
      disagreements,
    };
  }
  if (app.status === 'cutOver' && entry.platform === 'vercel') {
    disagreements.push('config_cutover_live_vercel');
  } else if (
    app.status === 'cutOver' &&
    entry.endpoint === 'origin' &&
    app.id !== 'marketing'
  ) {
    disagreements.push('config_cutover_target_broken');
  } else if (
    (app.current.hosting === 'nativeWorker' ||
      app.current.hosting === 'openNext') &&
    entry.platform === 'vercel'
  ) {
    disagreements.push('config_worker_live_vercel');
  } else if (app.current.hosting === 'vercel' && entry.platform === 'workers') {
    disagreements.push('config_vercel_live_worker');
  }
  const main = state.observation.main;
  let behindBy = entry.behindBy;
  let lagMs: number | null = null;
  let behindMain = false;
  let staleOver24h = false;
  if (entry.commit && main) {
    if (entry.commit === main.sha) {
      behindBy = 0;
      lagMs = 0;
    } else {
      const referenceAt = entry.commitAt ?? entry.builtAt;
      const rawLag = referenceAt
        ? Date.parse(main.at) - Date.parse(referenceAt)
        : null;
      if (rawLag !== null) {
        lagMs = Math.max(0, rawLag);
      }
      staleOver24h = lagMs !== null && lagMs > STALE_COMMIT_LAG_MS;
      // If referenceAt is newer than a stale fallback main.at and behindBy is
      // unknown, avoid falsely claiming the app lags main.
      behindMain =
        (behindBy !== null && behindBy > 0) ||
        (rawLag === null ? true : rawLag > 0);
      if (staleOver24h) disagreements.push('commit_lag_over_24h');
    }
  }
  return {
    app,
    live: {
      kind: 'live_verified',
      platform: entry.platform,
      commit: entry.commit,
      behindBy,
      lagMs,
      behindMain,
      staleOver24h,
      endpoint: entry.endpoint,
      targetStatus: entry.targetStatus ?? null,
      gatewayFamily: entry.gatewayFamily ?? null,
    },
    disagreements,
  };
}

export type StackSummary = {
  liveVerified: number;
  workers: number;
  vercel: number;
  unreachable: number;
  configOnly: number;
  disagreements: number;
  laggingOver24h: number;
};

export function summarizeAssessedStack(
  rows: readonly AssessedAppStack[]
): StackSummary {
  const summary: StackSummary = {
    liveVerified: 0,
    workers: 0,
    vercel: 0,
    unreachable: 0,
    configOnly: 0,
    disagreements: 0,
    laggingOver24h: 0,
  };
  for (const row of rows) {
    if (row.disagreements.length > 0) summary.disagreements += 1;
    if (row.live.kind === 'live_verified') {
      summary.liveVerified += 1;
      if (row.live.platform === 'workers') summary.workers += 1;
      else summary.vercel += 1;
      if (row.live.staleOver24h) summary.laggingOver24h += 1;
    } else if (row.live.kind === 'unreachable') {
      summary.unreachable += 1;
    } else {
      summary.configOnly += 1;
    }
  }
  return summary;
}

export const BUILD_TECH_STACK: readonly AppTechStack[] =
  typeof __ROADMAP_TECH_STACK__ === 'undefined' ? [] : __ROADMAP_TECH_STACK__;

export const BUILD_STACK_LIVE: StackObservation = parseStackObservation(
  typeof __ROADMAP_STACK_LIVE__ === 'undefined' ? null : __ROADMAP_STACK_LIVE__
);
