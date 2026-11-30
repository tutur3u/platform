/**
 * Production status aggregation: what every production surface serves, how
 * far it is from main and from the production pin, and the pin's CI and
 * migration state. Framework-free: the caller injects fetch, the clock, the
 * optional GitHub token and the admin app's own build.
 *
 * Every probe is bounded by a timeout and runs in parallel. A failed probe
 * degrades to an explicit state (unreachable, sign-in required, no build
 * marker) and never fails the snapshot.
 */
import type { ProductionProject, ProjectGroup, ProjectProbe } from './projects';

export const STATUS_REPO = 'tutur3u/platform';
export const MAIN_BRANCH = 'main';
export const PIN_BRANCH = 'production';
export const MIGRATIONS_DIR = 'apps/database/supabase/migrations/';
export const MIGRATIONS_WORKFLOW = 'supabase-production.yaml';
export const PROBE_TIMEOUT_MS = 4000;
export const GITHUB_TIMEOUT_MS = 5000;
/** Distinct live commits compared with main per snapshot. */
export const MAX_COMPARES = 24;
const MAX_BUILD_INFO_BYTES = 64 * 1024;
// Compare responses include file patches, and workflow runs include nested metadata.
const MAX_GITHUB_BYTES = 2 * 1024 * 1024;
/** GitHub lists at most 300 changed files per comparison. */
const COMPARE_FILE_LIMIT = 300;
const DAY_MS = 86_400_000;
const SHA = /^[0-9a-f]{40}$/;

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export interface SelfBuild {
  sha: string | null;
  builtAt: string | null;
  version: string | null;
}

export type ProbeResult =
  | {
      state: 'live';
      sha: string;
      builtAt: string | null;
      version: string | null;
    }
  | { state: 'auth_required' }
  | { state: 'missing' }
  | { state: 'unreachable' }
  | { state: 'no_identity' };

export type Drift =
  | { kind: 'current' }
  | { kind: 'on_pin' }
  | {
      kind: 'behind';
      commits: number;
      days: number | null;
      /** Older than the pin, or newer (published ahead of the pin). */
      pin: 'older' | 'newer' | 'unknown';
      /** Committer date of the live commit. */
      commitAt: string | null;
    }
  | { kind: 'unknown' }
  | { kind: 'not_compared' };

export interface ProjectStatus {
  id: string;
  name: string;
  group: ProjectGroup;
  href: string | null;
  held: boolean;
  probe: ProbeResult;
  drift: Drift;
}

export interface GitRef {
  sha: string;
  at: string | null;
}

export type RunVerdict = 'green' | 'red' | 'pending' | 'unknown';
export type MigrationRun =
  | 'succeeded'
  | 'failed'
  | 'pending'
  | 'not_run'
  | 'unknown';

export interface PinRuns {
  verdict: RunVerdict;
  total: number;
  succeeded: number;
  failed: number;
  pending: number;
  migrations: MigrationRun;
  migrationsUrl: string | null;
  failedNames: string[];
}

export interface ProductionStatusSnapshot {
  generatedAt: string;
  github: 'ok' | 'unavailable';
  main: GitRef | null;
  pin: GitRef | null;
  mainAheadOfPin: number | null;
  /** Migration files on main that the pin does not contain. */
  pendingMigrations: string[] | null;
  pendingMigrationsTruncated: boolean;
  pinRuns: PinRuns | null;
  projects: ProjectStatus[];
  summary: {
    platformTotal: number;
    /** Platform projects with a readable live commit. */
    platformKnown: number;
    onPin: number;
    current: number;
    behind: number;
    unreachable: number;
    /** Every platform project with a known commit serves the pin. */
    allOnPin: boolean;
    /** Newest build time among them when `allOnPin`. */
    allOnPinAt: string | null;
    /** Largest "days behind main" among platform projects. */
    maxDaysBehind: number | null;
  };
}

export interface AggregateOptions {
  fetcher: Fetcher;
  now: Date;
  projects: readonly ProductionProject[];
  githubToken?: string | null;
  selfBuild?: () => SelfBuild | null;
  probeTimeoutMs?: number;
  githubTimeoutMs?: number;
  onTimeout?: () => void;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

const text = (value: unknown) =>
  typeof value === 'string' && value.length > 0 ? value : null;

const isoOrNull = (value: unknown) => {
  const raw = text(value);
  return raw && !Number.isNaN(Date.parse(raw)) ? raw : null;
};

/**
 * fetch with one deadline that covers the response body too; resolves null
 * on any network failure, timeout or consumer error.
 */
export async function boundedFetch<T>(
  fetcher: Fetcher,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  consume: (response: Response, controller: AbortController) => T | Promise<T>,
  onTimeout?: () => void
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    onTimeout?.();
    controller.abort();
  }, timeoutMs);
  try {
    const response = await fetcher(url, { ...init, signal: controller.signal });
    try {
      controller.signal.throwIfAborted();
      return await consume(response, controller);
    } finally {
      if (response.body && !response.bodyUsed) {
        void response.body.cancel().catch(() => undefined);
      }
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Streams JSON, aborting once the body exceeds `maxBytes`. */
export async function readBoundedJson(
  response: Response,
  controller: AbortController,
  maxBytes: number
): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) return null;

  const { signal } = controller;
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener('abort', cancel, { once: true });
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = '';
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        controller.abort();
        throw new RangeError('Response exceeds byte limit');
      }
      body += decoder.decode(value, { stream: true });
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }

  try {
    return JSON.parse(body + decoder.decode());
  } catch {
    return null;
  }
}

/** Reads `commitHash` (or `commit`), `builtAt` and `version` from build-info. */
export function parseBuildInfo(value: unknown): ProbeResult {
  const body = record(value);
  const sha = text(body?.commitHash) ?? text(body?.commit);
  if (!body || !sha || !SHA.test(sha)) return { state: 'missing' };
  return {
    state: 'live',
    sha,
    builtAt: isoOrNull(body.builtAt),
    version: text(body.version),
  };
}

export async function probeProject(
  probe: ProjectProbe,
  options: Pick<
    AggregateOptions,
    'fetcher' | 'selfBuild' | 'probeTimeoutMs' | 'onTimeout'
  >
): Promise<ProbeResult> {
  const timeout = options.probeTimeoutMs ?? PROBE_TIMEOUT_MS;
  switch (probe.kind) {
    case 'none':
      return { state: 'no_identity' };
    case 'self': {
      const self = options.selfBuild?.();
      return self?.sha && SHA.test(self.sha)
        ? {
            state: 'live',
            sha: self.sha,
            builtAt: isoOrNull(self.builtAt),
            version: self.version,
          }
        : { state: 'missing' };
    }
    case 'build-header': {
      const result = await boundedFetch<ProbeResult>(
        options.fetcher,
        probe.url,
        { method: 'GET', redirect: 'manual', cache: 'no-store' },
        timeout,
        (response) => {
          const sha = response.headers.get('x-tuturuuu-build')?.trim() ?? '';
          if (SHA.test(sha))
            return { state: 'live', sha, builtAt: null, version: null };
          return response.status >= 500
            ? { state: 'unreachable' }
            : { state: 'missing' };
        },
        options.onTimeout
      );
      return result ?? { state: 'unreachable' };
    }
    case 'build-info': {
      const result = await boundedFetch<ProbeResult>(
        options.fetcher,
        probe.url,
        {
          method: 'GET',
          redirect: 'manual',
          cache: 'no-store',
          headers: { Accept: 'application/json' },
        },
        timeout,
        async (response, controller) => {
          if (response.status === 401 || response.status === 403)
            return { state: 'auth_required' };
          if (response.status >= 500) return { state: 'unreachable' };
          if (!response.ok) return { state: 'missing' };
          return parseBuildInfo(
            await readBoundedJson(response, controller, MAX_BUILD_INFO_BYTES)
          );
        },
        options.onTimeout
      );
      return result ?? { state: 'unreachable' };
    }
    default: {
      const exhaustive: never = probe;
      return exhaustive;
    }
  }
}

type GitHub = (path: string) => Promise<unknown | null>;

function createGitHub(options: AggregateOptions): GitHub {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const token = options.githubToken?.trim();
  if (token) headers.Authorization = `Bearer ${token}`;
  return (path) =>
    boundedFetch(
      options.fetcher,
      `https://api.github.com/repos/${STATUS_REPO}/${path}`,
      { headers, redirect: 'manual', cache: 'no-store' },
      options.githubTimeoutMs ?? GITHUB_TIMEOUT_MS,
      (response, controller) =>
        response.ok
          ? readBoundedJson(response, controller, MAX_GITHUB_BYTES)
          : null,
      options.onTimeout
    );
}

function parseCommit(value: unknown): GitRef | null {
  const body = record(value);
  const sha = text(body?.sha);
  if (!sha || !SHA.test(sha)) return null;
  const commit = record(body?.commit);
  const at =
    isoOrNull(record(commit?.committer)?.date) ??
    isoOrNull(record(commit?.author)?.date);
  return { sha, at };
}

interface CompareFacts {
  aheadBy: number;
  baseAt: string | null;
  files: { filename: string; status: string }[];
}

function parseCompare(value: unknown): CompareFacts | null {
  const body = record(value);
  if (!body || typeof body.ahead_by !== 'number') return null;
  const baseCommit = record(record(body.base_commit)?.commit);
  const files = Array.isArray(body.files)
    ? body.files.flatMap((file) => {
        const entry = record(file);
        const filename = text(entry?.filename);
        const status = text(entry?.status);
        return filename && status ? [{ filename, status }] : [];
      })
    : [];
  return {
    aheadBy: body.ahead_by,
    baseAt:
      isoOrNull(record(baseCommit?.committer)?.date) ??
      isoOrNull(record(baseCommit?.author)?.date),
    files,
  };
}

/** Workflow runs on the pin: the newest run of each workflow file counts. */
export function summarizePinRuns(value: unknown): PinRuns | null {
  const runs = record(value)?.workflow_runs;
  if (!Array.isArray(runs)) return null;
  const latest = new Map<string, Record<string, unknown>>();
  for (const raw of runs) {
    const run = record(raw);
    const path = text(run?.path);
    if (!run || !path) continue;
    const previous = latest.get(path);
    const at = Date.parse(text(run.created_at) ?? '');
    const previousAt = Date.parse(text(previous?.created_at) ?? '');
    if (!previous || at > previousAt) latest.set(path, run);
  }
  const summary: PinRuns = {
    verdict: 'unknown',
    total: latest.size,
    succeeded: 0,
    failed: 0,
    pending: 0,
    migrations: 'not_run',
    migrationsUrl: null,
    failedNames: [],
  };
  for (const [path, run] of latest) {
    const status = text(run.status);
    const conclusion = text(run.conclusion);
    let state: 'succeeded' | 'failed' | 'pending' | 'other';
    if (status !== 'completed') state = 'pending';
    else if (
      conclusion === 'success' ||
      conclusion === 'skipped' ||
      conclusion === 'neutral'
    )
      state = 'succeeded';
    else if (conclusion === 'cancelled') state = 'other';
    else state = 'failed';
    if (state === 'succeeded') summary.succeeded += 1;
    if (state === 'pending') summary.pending += 1;
    if (state === 'failed') {
      summary.failed += 1;
      summary.failedNames.push(text(run.name) ?? path);
    }
    if (path.endsWith(`/${MIGRATIONS_WORKFLOW}`)) {
      summary.migrations = state === 'other' ? 'unknown' : state;
      summary.migrationsUrl = text(run.html_url);
    }
  }
  summary.failedNames.sort();
  summary.verdict =
    summary.total === 0
      ? 'unknown'
      : summary.failed > 0
        ? 'red'
        : summary.pending > 0
          ? 'pending'
          : 'green';
  return summary;
}

function daysBetween(later: string | null, earlier: string | null) {
  if (!later || !earlier) return null;
  const diff = Date.parse(later) - Date.parse(earlier);
  return Number.isFinite(diff) ? Math.max(0, Math.floor(diff / DAY_MS)) : null;
}

export function deriveDrift(
  probe: ProbeResult,
  group: ProjectGroup,
  context: {
    main: GitRef | null;
    pin: GitRef | null;
    pinBehind: number | null;
    compares: Map<string, CompareFacts | null>;
  }
): Drift {
  if (group === 'external') return { kind: 'not_compared' };
  if (probe.state !== 'live') return { kind: 'unknown' };
  if (context.main && probe.sha === context.main.sha)
    return { kind: 'current' };
  if (context.pin && probe.sha === context.pin.sha) return { kind: 'on_pin' };
  const facts = context.compares.get(probe.sha);
  if (!facts) return { kind: 'unknown' };
  const pin =
    context.pinBehind === null
      ? 'unknown'
      : facts.aheadBy > context.pinBehind
        ? 'older'
        : 'newer';
  return {
    kind: 'behind',
    commits: facts.aheadBy,
    days: daysBetween(context.main?.at ?? null, facts.baseAt),
    pin,
    commitAt: facts.baseAt,
  };
}

export async function aggregateProductionStatus(
  options: AggregateOptions
): Promise<ProductionStatusSnapshot> {
  const github = createGitHub(options);
  const [probes, mainRaw, pinRaw] = await Promise.all([
    Promise.all(
      options.projects.map((project) => probeProject(project.probe, options))
    ),
    github(`commits/${MAIN_BRANCH}`),
    github(`commits/${PIN_BRANCH}`),
  ]);
  const main = parseCommit(mainRaw);
  const pin = parseCommit(pinRaw);

  const liveShas = new Set<string>();
  options.projects.forEach((project, index) => {
    const probe = probes[index];
    if (
      project.group !== 'external' &&
      probe?.state === 'live' &&
      probe.sha !== main?.sha &&
      probe.sha !== pin?.sha
    )
      liveShas.add(probe.sha);
  });
  const compareShas = [...liveShas].slice(0, MAX_COMPARES);

  const [pinCompareRaw, runsRaw, ...liveCompares] = await Promise.all([
    main && pin
      ? github(`compare/${pin.sha}...${main.sha}?per_page=1`)
      : Promise.resolve(null),
    pin
      ? github(`actions/runs?head_sha=${pin.sha}&per_page=100`)
      : Promise.resolve(null),
    ...compareShas.map((sha) =>
      main
        ? github(`compare/${sha}...${main.sha}?per_page=1`)
        : Promise.resolve(null)
    ),
  ]);

  const pinCompare = parseCompare(pinCompareRaw);
  const compares = new Map<string, CompareFacts | null>();
  compareShas.forEach((sha, index) => {
    compares.set(sha, parseCompare(liveCompares[index]));
  });
  const pinBehind =
    main && pin && main.sha === pin.sha ? 0 : (pinCompare?.aheadBy ?? null);

  const projects: ProjectStatus[] = options.projects.map((project, index) => {
    const probe = probes[index] ?? { state: 'unreachable' };
    return {
      id: project.id,
      name: project.name,
      group: project.group,
      href: project.href,
      held: project.held ?? false,
      probe,
      drift: deriveDrift(probe, project.group, {
        main,
        pin,
        pinBehind,
        compares,
      }),
    };
  });

  const platform = projects.filter((project) => project.group !== 'external');
  const known = platform.filter((project) => project.probe.state === 'live');
  const onPinProjects = known.filter(
    (project) =>
      project.probe.state === 'live' && project.probe.sha === pin?.sha
  );
  const allOnPin =
    pin !== null && known.length > 0 && onPinProjects.length === known.length;
  const builtTimes = onPinProjects
    .map((project) =>
      project.probe.state === 'live' ? project.probe.builtAt : null
    )
    .filter((value): value is string => value !== null)
    .sort();
  const behindDays = platform
    .map((project) =>
      project.drift.kind === 'behind' && !project.held
        ? project.drift.days
        : null
    )
    .filter((value): value is number => value !== null);

  const migrationFiles = pinCompare
    ? pinCompare.files
        .filter(
          (file) =>
            file.status === 'added' && file.filename.startsWith(MIGRATIONS_DIR)
        )
        .map((file) => file.filename.slice(MIGRATIONS_DIR.length))
        .sort()
    : null;

  return {
    generatedAt: options.now.toISOString(),
    github: main && pin ? 'ok' : 'unavailable',
    main,
    pin,
    mainAheadOfPin: pinBehind,
    pendingMigrations: pinBehind === 0 ? [] : migrationFiles,
    pendingMigrationsTruncated:
      (pinCompare?.files.length ?? 0) >= COMPARE_FILE_LIMIT,
    pinRuns: summarizePinRuns(runsRaw),
    projects,
    summary: {
      platformTotal: platform.length,
      platformKnown: known.length,
      onPin: onPinProjects.length,
      current: platform.filter((project) => project.drift.kind === 'current')
        .length,
      behind: platform.filter(
        (project) => project.drift.kind === 'behind' && !project.held
      ).length,
      unreachable: platform.filter(
        (project) => project.probe.state === 'unreachable'
      ).length,
      allOnPin,
      allOnPinAt: allOnPin ? (builtTimes.at(-1) ?? null) : null,
      maxDaysBehind: behindDays.length ? Math.max(...behindDays) : null,
    },
  };
}
