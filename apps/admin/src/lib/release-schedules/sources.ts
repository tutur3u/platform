/**
 * Read-only readings behind the scheduled releases view. Every parser keeps
 * only the fields the page shows: operator notes, actors, run titles and
 * unknown fields never leave this file.
 */
import {
  RELEASE_ATTEMPT_OUTCOMES,
  type ReleaseAttempt,
  type ReleaseLive,
} from '@tuturuuu/internal-api/infrastructure';
import {
  boundedFetch,
  type Fetcher,
  readBoundedJson,
} from '../production-status/aggregate';

const REPOSITORY = 'tutur3u/platform';
const TIMEOUT_MS = 5000;
const STATUS_BYTES = 1024 * 1024;
const VERSION_BYTES = 16 * 1024;
const SHA = /^[0-9a-f]{40}$/;
const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[0-9A-Za-z.-]{1,60})?$/;

type Json = Record<string, unknown>;
const record = (value: unknown): Json | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Json)
    : null;
const time = (value: unknown) => {
  const parsed = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isNaN(parsed) ? null : parsed;
};
const version = (value: unknown) =>
  typeof value === 'string' && VERSION.test(value) ? value : null;

export const workflowUrl = (file: string) =>
  `https://github.com/${REPOSITORY}/actions/workflows/${file}`;

export interface WorkflowRun extends ReleaseAttempt {
  /** Which of the asked title patterns it matches; the title is not kept. */
  matches: string[];
  scheduled: boolean;
  /** When it was first created; `at` is later for a run started again. */
  createdAt: number;
  signedAt?: number;
  /** The asked steps that succeeded; null when nobody looked. */
  steps: string[] | null;
  /** It was held back until then. */
  holdUntil: number | null;
}

/** A run's public page, built from its number alone. */
export const runUrl = (id: unknown) =>
  typeof id === 'number' && Number.isSafeInteger(id) && id > 0
    ? `https://github.com/${REPOSITORY}/actions/runs/${id}`
    : null;

export type WorkflowSwitch = 'on' | 'by_hand' | 'inactive' | 'off';
const SWITCH: Record<string, WorkflowSwitch> = {
  active: 'on',
  disabled_manually: 'by_hand',
  disabled_inactivity: 'inactive',
};

export const STATUS_ADDRESS = `https://github.com/${REPOSITORY}/releases/download/app-release-status/release-schedules.json`;

/** What GitHub knew when the status file was written. */
/** What the repository's variables tell the web timer. */
export interface WebTimer {
  enabled: boolean;
  /** Apps left out for now; null when the list was unclear. */
  leftOut: string[] | null;
}

export interface GithubStatus {
  writtenAt: number;
  webTimer: WebTimer;
  canaryScheduleEnabled?: boolean;
  states: Map<string, WorkflowSwitch>;
  /** By file; the patterns say which runs somebody looked for. */
  runs: Map<string, { patterns: string[]; runs: WorkflowRun[] }>;
}

const strings = (value: unknown): string[] | null =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string')
    ? value
    : null;

function parseRun(value: unknown): WorkflowRun | null {
  const run = record(value);
  const at = time(run?.at);
  const createdAt = time(run?.created);
  const matches = strings(run?.matches);
  const steps = run?.steps === null ? null : strings(run?.steps);
  const outcome = RELEASE_ATTEMPT_OUTCOMES.find((one) => one === run?.outcome);
  if (
    !run ||
    at === null ||
    createdAt === null ||
    !matches ||
    (run.steps !== null && !steps) ||
    typeof run.scheduled !== 'boolean' ||
    !outcome
  )
    return null;
  const signedAt = time(run.signedAt);
  return {
    at,
    createdAt,
    ...(signedAt !== null && { signedAt }),
    outcome,
    url: runUrl(run.id),
    matches,
    scheduled: run.scheduled,
    steps,
    holdUntil: time(run.holdUntil),
  };
}

/** The file scripts/release-schedules/status.mjs writes; all of it or null. */
export function parseStatus(value: unknown): GithubStatus | null {
  const body = record(value);
  const workflows = record(body?.workflows);
  const writtenAt = time(body?.writtenAt);
  if (body?.schema !== 1 || !workflows || writtenAt === null) return null;
  const web = record(body.webTimer);
  const leftOut = strings(web?.leftOut);
  if (typeof web?.enabled !== 'boolean' || (!leftOut && web.leftOut !== null))
    return null;
  const states: GithubStatus['states'] = new Map();
  const runs: GithubStatus['runs'] = new Map();
  for (const [file, entry] of Object.entries(workflows)) {
    const workflow = record(entry);
    const patterns = strings(workflow?.patterns);
    if (!workflow || !patterns || typeof workflow.state !== 'string')
      return null;
    states.set(file, SWITCH[workflow.state] ?? 'off');
    if (workflow.runs === null) continue;
    if (!Array.isArray(workflow.runs)) return null;
    const parsed = workflow.runs.flatMap((run) => parseRun(run) ?? []);
    if (parsed.length < workflow.runs.length) return null;
    runs.set(file, { patterns, runs: parsed.sort((a, b) => b.at - a.at) });
  }
  return {
    writtenAt,
    webTimer: { enabled: web.enabled, leftOut },
    ...(typeof body.canaryScheduleEnabled === 'boolean' && {
      canaryScheduleEnabled: body.canaryScheduleEnabled,
    }),
    states,
    runs,
  };
}

export interface FollowApp {
  held: boolean;
  stopped: boolean;
  differs: boolean;
  /** A release that failed for good, or one that waits to be tried again. */
  stuck: boolean;
  /**
   * What the driver has running, or its last failure. A success is left out:
   * only the provider can say that a version is live.
   */
  attempt: ReleaseAttempt | null;
}

function followAttempt(app: Json): ReleaseAttempt | null {
  const running = record(app.inFlight);
  const last = record(app.lastOutcome);
  const from = running ?? last;
  const at = running ? running.dispatchedAt : last?.finishedAt;
  if (!from || typeof at !== 'number' || !Number.isSafeInteger(at)) return null;
  const outcome = running ? 'running' : last?.outcome;
  return outcome === 'running' ||
    outcome === 'failed' ||
    outcome === 'cancelled'
    ? { at, outcome, url: runUrl(from.runId) }
    : null;
}
export interface FollowState {
  enabled: boolean;
  stopped: boolean;
  apps: Map<string, FollowApp>;
}

/** The web driver's state. Hold notes are left out on purpose. */
export function parseFollow(value: unknown): FollowState | null {
  const body = record(value);
  const meta = record(body?.meta);
  if (
    typeof body?.enabled !== 'boolean' ||
    typeof meta?.stopped !== 'boolean' ||
    !Array.isArray(body.apps)
  )
    return null;
  const apps = new Map<string, FollowApp>();
  for (const entry of body.apps) {
    const app = record(entry);
    if (
      typeof app?.app !== 'string' ||
      typeof app.held !== 'boolean' ||
      typeof app.blockedByEnv !== 'boolean' ||
      typeof app.liveDiverged !== 'boolean'
    )
      return null;
    apps.set(app.app, {
      held: app.held,
      stopped: app.blockedByEnv,
      differs: app.liveDiverged,
      stuck:
        !record(app.inFlight) &&
        (app.exhaustedSha != null || record(app.queued)?.lastError != null),
      attempt: followAttempt(app),
    });
  }
  return { enabled: body.enabled, stopped: meta.stopped, apps };
}

export type LiveVersion = Omit<ReleaseLive, 'checkedAt'>;

export const LIVE_ADDRESSES = {
  'desktop-stable': 'https://tuturuuu.com/desktop/download/latest.json',
  lumen: 'https://tuturuuu.com/lumen/download/latest.json',
} as const;
export type LiveAddress = keyof typeof LIVE_ADDRESSES;
export const isLiveAddress = (value: string): value is LiveAddress =>
  Object.hasOwn(LIVE_ADDRESSES, value);

export function parseLive(value: unknown): LiveVersion | null {
  const body = record(value);
  const name = version(body?.version);
  if (!body || !name) return null;
  const build =
    typeof body.build === 'number' && Number.isSafeInteger(body.build)
      ? body.build
      : null;
  return {
    version: build === null ? name : `${name} (${build})`,
    sha: typeof body.sha === 'string' && SHA.test(body.sha) ? body.sha : null,
    publishedAt: time(body.publishedAt) ?? time(body.published),
  };
}

export function createReaders(options: {
  fetcher: Fetcher;
  timeoutMs?: number;
}) {
  const timeout = options.timeoutMs ?? TIMEOUT_MS;
  const json = (url: string, headers: HeadersInit, bytes: number) =>
    boundedFetch(
      options.fetcher,
      url,
      { headers, cache: 'no-store' },
      timeout,
      (response, controller) =>
        response.ok ? readBoundedJson(response, controller, bytes) : null
    );
  const open = {
    Accept: 'application/json',
    'User-Agent': 'Tuturuuu-Release-Schedules',
  };

  return {
    async status() {
      return parseStatus(await json(STATUS_ADDRESS, open, STATUS_BYTES));
    },
    async live(address: LiveAddress) {
      return parseLive(
        await json(LIVE_ADDRESSES[address], open, VERSION_BYTES)
      );
    },
    async npm(name: string) {
      const tags = record(
        await json(
          `https://registry.npmjs.org/-/package/${encodeURIComponent(name)}/dist-tags`,
          open,
          VERSION_BYTES
        )
      );
      return version(tags?.latest);
    },
  };
}
export type Readers = ReturnType<typeof createReaders>;
