export type TechStack = {
  framework: 'next' | 'start' | 'other';
  bundler: 'next' | 'vitePlus' | 'vitePlusVoid' | 'vite' | 'other';
  hosting: 'openNext' | 'nativeWorker' | null;
  deployCli: 'cf' | 'wrangler' | null;
  url: string | null;
};

export type AppTechStack = {
  id: string;
  current: TechStack;
  /** Public subdomain or special host origin (e.g. https://ttr.gg), when any. */
  publicOrigin?: string | null;
  /** Shared Cloudflare Worker serving this app when consolidated (e.g. tuturuuu-worlds). */
  servedByWorker?: string | null;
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

export type StackWebFamilyLive = {
  family: string;
  commit: string | null;
  commitAt: string | null;
  builtAt: string | null;
  behindBy: number | null;
};

/** Enabled Web gateway families that must all verify before Web counts as current. */
export const EXPECTED_WEB_FAMILIES = [
  'api-core',
  'api-ops',
  'public-auth',
  'dashboard',
  'dashboard-apps',
  'web-rest',
] as const;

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
  /** Per-family live commits for multi-family Web gateway rollouts. */
  families?: StackWebFamilyLive[];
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
      let families: StackWebFamilyLive[] | undefined;
      if (Array.isArray(entry.families)) {
        const parsedFamilies: StackWebFamilyLive[] = [];
        const seenFamilies = new Set<string>();
        for (const rawFam of entry.families.slice(0, 16)) {
          if (!rawFam || typeof rawFam !== 'object') continue;
          const fam = rawFam as Partial<StackWebFamilyLive>;
          if (
            typeof fam.family !== 'string' ||
            !/^[a-z0-9-]{1,48}$/.test(fam.family) ||
            seenFamilies.has(fam.family)
          )
            continue;
          seenFamilies.add(fam.family);
          const famCommit =
            typeof fam.commit === 'string' && SHA.test(fam.commit)
              ? fam.commit
              : null;
          const famCommitAt = famCommit ? validIso(fam.commitAt) : null;
          const famBuiltAt = validIso(fam.builtAt);
          const famBehindBy =
            famCommit &&
            typeof fam.behindBy === 'number' &&
            Number.isInteger(fam.behindBy) &&
            fam.behindBy >= 0
              ? fam.behindBy
              : null;
          parsedFamilies.push({
            family: fam.family,
            commit: famCommit,
            commitAt: famCommitAt,
            builtAt: famBuiltAt,
            behindBy: famBehindBy,
          });
        }
        if (parsedFamilies.length > 0) families = parsedFamilies;
      }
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
        ...(families ? { families } : {}),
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

export type WebFamiliesSummary = {
  oldest: StackWebFamilyLive | null;
  newest: StackWebFamilyLive | null;
  mixed: boolean;
  lagging: StackWebFamilyLive[];
};

/**
 * Order two verified Web family observations oldest-first (negative when `a`
 * lags further behind `main` than `b`). Any commit differing from `mainSha` is
 * strictly older than `mainSha`; unknown timestamps sort older than known ones
 * so an unindexed lagging family is never masked by a newer family.
 */
export function compareWebFamilyOldness(
  a: StackWebFamilyLive,
  b: StackWebFamilyLive,
  mainSha: string | null
): number {
  if (mainSha) {
    const aIsMain = a.commit === mainSha;
    const bIsMain = b.commit === mainSha;
    if (aIsMain !== bIsMain) return aIsMain ? 1 : -1;
  }
  if (a.behindBy !== null && b.behindBy !== null && a.behindBy !== b.behindBy) {
    return b.behindBy - a.behindBy;
  }
  if (a.behindBy !== null && b.behindBy === null && a.behindBy === 0) return 1;
  if (b.behindBy !== null && a.behindBy === null && b.behindBy === 0) return -1;
  const aAt = a.commitAt ?? a.builtAt;
  const bAt = b.commitAt ?? b.builtAt;
  const aMs = aAt ? Date.parse(aAt) : Number.NaN;
  const bMs = bAt ? Date.parse(bAt) : Number.NaN;
  if (Number.isFinite(aMs) && Number.isFinite(bMs) && aMs !== bMs) {
    return aMs - bMs;
  }
  if (!Number.isFinite(aMs) && Number.isFinite(bMs)) return -1;
  if (Number.isFinite(aMs) && !Number.isFinite(bMs)) return 1;
  return (a.commit ?? '').localeCompare(b.commit ?? '');
}

/**
 * Summarize multi-family Web probe results into the oldest verified family,
 * newest verified family, whether families are mixed/incomplete, and the list
 * of lagging or unverified families. When `requiredFamilies` is provided, any
 * missing expected family is treated as unverified so incomplete family lists
 * never report as fully current.
 */
export function summarizeWebFamilies(
  families: readonly StackWebFamilyLive[],
  mainSha: string | null,
  requiredFamilies?: readonly string[]
): WebFamiliesSummary {
  const byName = new Map(families.map((fam) => [fam.family, fam]));
  const normalized: StackWebFamilyLive[] = requiredFamilies
    ? [
        ...requiredFamilies.map(
          (family) =>
            byName.get(family) ?? {
              family,
              commit: null,
              commitAt: null,
              builtAt: null,
              behindBy: null,
            }
        ),
        ...families.filter((fam) => !requiredFamilies.includes(fam.family)),
      ]
    : [...families];
  const verified = normalized.filter((f) => f.commit !== null);
  const unverified = normalized.filter((f) => f.commit === null);
  if (verified.length === 0) {
    return {
      oldest: null,
      newest: null,
      mixed: false,
      lagging: unverified,
    };
  }
  const ordered = [...verified].sort((a, b) =>
    compareWebFamilyOldness(a, b, mainSha)
  );
  const oldest = ordered[0] ?? null;
  const newest = ordered[ordered.length - 1] ?? null;
  const distinctCommits = new Set(verified.map((f) => f.commit));
  const mixed = distinctCommits.size > 1 || unverified.length > 0;
  const lagging = mixed
    ? normalized.filter(
        (f) =>
          f.commit === null || (newest?.commit && f.commit !== newest.commit)
      )
    : [];
  return { oldest, newest, mixed, lagging };
}

export type StackDisagreementKind =
  | 'config_cutover_live_vercel'
  | 'config_cutover_target_broken'
  | 'config_cutover_unreachable'
  | 'config_worker_live_vercel'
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
      families: StackWebFamilyLive[];
      laggingFamilies: StackWebFamilyLive[];
      mixedFamilies: boolean;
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
  } else if (app.status === 'cutOver' && entry.endpoint === 'origin') {
    disagreements.push('config_cutover_target_broken');
  } else if (
    (app.current.hosting === 'nativeWorker' ||
      app.current.hosting === 'openNext') &&
    entry.platform === 'vercel'
  ) {
    disagreements.push('config_worker_live_vercel');
  }
  const main = state.observation.main;
  const isMultiFamilyWeb =
    app.id === 'web' || (entry.families?.length ?? 0) > 0;
  const rawFamilies = entry.families ?? [];
  const familySummary = isMultiFamilyWeb
    ? summarizeWebFamilies(
        rawFamilies,
        main?.sha ?? null,
        app.id === 'web' ? EXPECTED_WEB_FAMILIES : undefined
      )
    : null;
  const hasCompleteWebFamilies =
    !isMultiFamilyWeb ||
    (familySummary !== null &&
      familySummary.oldest !== null &&
      !familySummary.mixed &&
      familySummary.lagging.length === 0);
  // For multi-family Web, never fall back to a top-level aggregate commit when
  // families are present and all unverified, or when expected families are missing.
  const effectiveCommit = isMultiFamilyWeb
    ? (familySummary?.oldest?.commit ??
      (rawFamilies.length === 0 ? entry.commit : null))
    : entry.commit;
  const effectiveCommitAt = isMultiFamilyWeb
    ? (familySummary?.oldest?.commitAt ??
      (rawFamilies.length === 0 ? entry.commitAt : null))
    : entry.commitAt;
  const effectiveBuiltAt = isMultiFamilyWeb
    ? (familySummary?.oldest?.builtAt ??
      (rawFamilies.length === 0 ? entry.builtAt : null))
    : entry.builtAt;
  const mixedFamilies =
    (familySummary?.mixed ?? false) ||
    (isMultiFamilyWeb && !hasCompleteWebFamilies && effectiveCommit !== null);
  const laggingFamilies = familySummary?.lagging ?? [];
  let behindBy = isMultiFamilyWeb
    ? (familySummary?.oldest?.behindBy ??
      (rawFamilies.length === 0 ? entry.behindBy : null))
    : entry.behindBy;
  let lagMs: number | null = null;
  let behindMain = mixedFamilies || !hasCompleteWebFamilies;
  let staleOver24h = false;
  if (effectiveCommit && main) {
    if (effectiveCommit === main.sha) {
      behindBy = !hasCompleteWebFamilies ? null : 0;
      lagMs = !hasCompleteWebFamilies ? null : 0;
    } else {
      const referenceAt = effectiveCommitAt ?? effectiveBuiltAt;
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
        !hasCompleteWebFamilies ||
        (behindBy !== null && behindBy > 0) ||
        (rawLag === null ? true : rawLag > 0);
      if (staleOver24h) disagreements.push('commit_lag_over_24h');
    }
  }
  if (!hasCompleteWebFamilies && behindBy === 0) {
    behindBy = null;
  }
  return {
    app,
    live: {
      kind: 'live_verified',
      platform: entry.platform,
      commit: effectiveCommit,
      behindBy,
      lagMs,
      behindMain,
      staleOver24h,
      endpoint: entry.endpoint,
      targetStatus: entry.targetStatus ?? null,
      gatewayFamily: entry.gatewayFamily ?? null,
      families: rawFamilies,
      laggingFamilies,
      mixedFamilies,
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
