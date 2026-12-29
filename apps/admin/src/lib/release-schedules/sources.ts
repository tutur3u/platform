/**
 * Read-only readings behind the scheduled releases view. Every parser keeps
 * only the fields the page shows: operator notes, actors, run titles and
 * unknown fields never leave this file.
 */
import type {
  ReleaseAttempt,
  ReleaseAttemptOutcome,
  ReleaseLive,
} from '@tuturuuu/internal-api/infrastructure';
import {
  boundedFetch,
  type Fetcher,
  readBoundedJson,
} from '../production-status/aggregate';

const REPOSITORY = 'tutur3u/platform';
const TIMEOUT_MS = 5000;
const LIST_BYTES = 2 * 1024 * 1024;
const VERSION_BYTES = 16 * 1024;
const RUNS = 50;
const SHA = /^[0-9a-f]{40}$/;
const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[0-9A-Za-z.-]{1,60})?$/;
const FILE = /^[A-Za-z0-9._-]{1,100}\.ya?ml$/;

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
  title: string;
  scheduled: boolean;
}

function outcomeOf(
  status: unknown,
  conclusion: unknown
): ReleaseAttemptOutcome {
  if (typeof status !== 'string') return 'unknown';
  if (status !== 'completed') return 'running';
  switch (conclusion) {
    case 'success':
      return 'succeeded';
    case 'failure':
    case 'timed_out':
    case 'startup_failure':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
    case 'skipped':
      return 'skipped';
    default:
      return 'unknown';
  }
}

/** Runs of main, newest first. Null when the answer is not a run list. */
export function parseRuns(value: unknown): WorkflowRun[] | null {
  const runs = record(value)?.workflow_runs;
  if (!Array.isArray(runs)) return null;
  return runs
    .flatMap((entry) => {
      const run = record(entry);
      const at = time(run?.created_at);
      if (!run || at === null || run.head_branch !== 'main') return [];
      const id = Number.isSafeInteger(run.id) ? run.id : null;
      return [
        {
          at,
          outcome: outcomeOf(run.status, run.conclusion),
          url:
            id === null
              ? null
              : `https://github.com/${REPOSITORY}/actions/runs/${id}`,
          title: typeof run.display_title === 'string' ? run.display_title : '',
          scheduled: run.event === 'schedule',
        },
      ];
    })
    .sort((a, b) => b.at - a.at);
}

/** File name to "is it switched on", for one page of the workflow list. */
export function parseWorkflowStates(
  value: unknown
): { total: number; count: number; states: [string, boolean][] } | null {
  const body = record(value);
  if (!Array.isArray(body?.workflows) || typeof body.total_count !== 'number')
    return null;
  return {
    total: body.total_count,
    count: body.workflows.length,
    states: body.workflows.flatMap((entry): [string, boolean][] => {
      const workflow = record(entry);
      if (
        typeof workflow?.path !== 'string' ||
        typeof workflow.state !== 'string'
      )
        return [];
      const file = workflow.path.replace(/^\.github\/workflows\//, '');
      return FILE.test(file) ? [[file, workflow.state === 'active']] : [];
    }),
  };
}

export interface FollowApp {
  held: boolean;
  stopped: boolean;
  differs: boolean;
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
    if (typeof app?.app !== 'string') return null;
    apps.set(app.app, {
      held: app.held === true,
      stopped: app.blockedByEnv === true,
      differs: app.liveDiverged === true,
    });
  }
  return { enabled: body.enabled, stopped: meta.stopped, apps };
}

export type LiveVersion = Omit<ReleaseLive, 'checkedAt'>;

export const LIVE_ADDRESSES = {
  'desktop-stable': 'https://tuturuuu.com/desktop/download/latest.json',
  lumen: 'https://tuturuuu.com/lumen/download/latest.json',
  'mobile-ios': `https://github.com/${REPOSITORY}/releases/download/app-release-status/ios.json`,
  'mobile-android': `https://github.com/${REPOSITORY}/releases/download/app-release-status/android.json`,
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
  token: string | null;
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
  const github = (path: string) =>
    json(
      `https://api.github.com/repos/${REPOSITORY}/actions/${path}`,
      {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Tuturuuu-Release-Schedules',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      LIST_BYTES
    );
  const open = {
    Accept: 'application/json',
    'User-Agent': 'Tuturuuu-Release-Schedules',
  };

  return {
    async runs(file: string) {
      if (!FILE.test(file)) return null;
      return parseRuns(
        await github(
          `workflows/${file}/runs?branch=main&per_page=${RUNS}&exclude_pull_requests=true`
        )
      );
    },
    /** All workflows, or null: a missing one must not look switched off. */
    async workflowStates() {
      const states = new Map<string, boolean>();
      let seen = 0;
      for (let page = 1; page <= 5; page++) {
        const part = parseWorkflowStates(
          await github(`workflows?per_page=100&page=${page}`)
        );
        if (!part) return null;
        for (const [file, active] of part.states) states.set(file, active);
        seen += part.count;
        if (seen >= part.total) return states;
        if (part.count === 0) return null;
      }
      return null;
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
