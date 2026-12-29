import type { ProcessorContext, ProcessorResult } from './types';

// Starts a fixed list of workflows on main when GitHub's own timer did not.
//
// The key (GITHUB_WORKFLOW_START_TOKEN) needs Actions: write, which GitHub
// cannot narrow to certain workflows or to starts. This file is therefore the
// limit: the key never leaves it, `githubCall` is the only place that sends it,
// and `githubRequest` can build only the three requests in `CALLS`. Nothing
// outside this file can name a workflow, and no start carries an input.
//
// Every slot leaves marks in the ledger: "<file>@<slot> <state>[ <reason>]".
// "asking" is stored before the start, so a lost answer or a crash is never
// followed by a second start; later ticks only look for the run. GitHub's clear
// refusals may be tried again, three times per slot. A missed slot can still
// start until the next one begins; older slots are dropped, because each of
// these workflows works from the current state of main.
//
// Trouble with one workflow is recorded in its marks and never charged to the
// job's failure budget, which would stop the other workflows too.

export const WORKFLOW_STARTS_JOB = 'github-workflow-starts';
export const WORKFLOW_STARTS_REPOSITORY = 'tutur3u/platform';
const API = 'https://api.github.com';
const REQUEST_TIMEOUT_MS = 5_000;
/** Time a workflow needs before it is begun: three calls and the ledger. */
const WORKFLOW_BUDGET_MS = 3 * REQUEST_TIMEOUT_MS + 5_000;
const MAX_BODY_LENGTH = 1024 * 1024;
const MAX_REFUSALS = 3;
const MARKS_KEPT_MS = 7 * 24 * 60 * 60_000;
/** Answers that prove GitHub started nothing. */
const REFUSALS = new Set([401, 403, 404, 422, 429]);
const HOUR_MS = 60 * 60_000;

export interface WorkflowStart {
  file: string;
  /** UTC hours; every hour when absent. */
  hours?: readonly number[];
  minute: 0 | 15 | 30 | 45;
}

// Only workflows that publish nothing and take no input. The times are those in
// their files. Not security-checks.yaml: release checks accept a manual run on
// main as evidence for its commit (scripts/ci/beta-release.mjs), so a start
// from here could replace the green push run.
export const WORKFLOW_STARTS: readonly WorkflowStart[] = Object.freeze([
  { file: 'security-review-sweep.yaml', minute: 30 },
  { file: 'security-scan.yaml', hours: [20], minute: 15 },
  { file: 'route-permissions.yaml', hours: [20], minute: 0 },
  { file: 'desktop-staged-cleanup.yaml', hours: [18], minute: 15 },
]);

function startToken(env: { GITHUB_WORKFLOW_START_TOKEN?: string }) {
  const token = env.GITHUB_WORKFLOW_START_TOKEN?.trim() ?? '';
  return /^github_pat_[A-Za-z0-9_]{20,255}$/.test(token) ? token : null;
}

export function hasWorkflowStartToken(env: {
  GITHUB_WORKFLOW_START_TOKEN?: string;
}) {
  return startToken(env) !== null;
}

/** Entries switched on by name; an unknown name switches everything off. */
export function selectedStarts(value: string | undefined) {
  const names = (value ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  const known = new Set(WORKFLOW_STARTS.map((start) => start.file));
  if (names.some((name) => !known.has(name))) return null;
  return WORKFLOW_STARTS.filter((start) => names.includes(start.file));
}

/** The newest slot at or before [now]. */
export function latestSlot(start: WorkflowStart, now: number) {
  const hour = Math.floor(now / HOUR_MS) * HOUR_MS;
  for (let back = 0; back <= 24; back++) {
    const slot = hour - back * HOUR_MS + start.minute * 60_000;
    if (
      slot <= now &&
      (!start.hours || start.hours.includes(new Date(slot).getUTCHours()))
    )
      return slot;
  }
  throw new Error('A workflow start needs at least one hour');
}

export const CALLS = ['timer-runs', 'manual-runs', 'start'] as const;
export type Call = (typeof CALLS)[number];

/** Every request this key can make. */
export function githubRequest(start: WorkflowStart, slot: number, call: Call) {
  const workflow = `${API}/repos/${WORKFLOW_STARTS_REPOSITORY}/actions/workflows/${start.file}`;
  if (call === 'start')
    return {
      body: JSON.stringify({ ref: 'main' }),
      method: 'POST',
      url: `${workflow}/dispatches`,
    };
  const event = call === 'timer-runs' ? 'schedule' : 'workflow_dispatch';
  const created = encodeURIComponent(`>=${isoSlot(slot)}`);
  return {
    body: undefined,
    method: 'GET',
    url: `${workflow}/runs?branch=main&event=${event}&created=${created}&per_page=5`,
  };
}

function isoSlot(slot: number) {
  return new Date(slot).toISOString().replace('.000Z', 'Z');
}

/** The only function that sends the key. Every call is logged by name. */
async function githubCall(
  context: ProcessorContext,
  start: WorkflowStart,
  slot: number,
  call: Call
): Promise<{ body: unknown; status: number }> {
  const token = startToken(context.env);
  if (!token || !WORKFLOW_STARTS.includes(start))
    throw new Error('Workflow start refused');
  const request = githubRequest(start, slot, call);
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const log = { call, slot: isoSlot(slot), workflow: start.file };
  let response: Response;
  try {
    response = await context.fetch(request.url, {
      method: request.method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': context.userAgent,
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: request.body,
      redirect: 'manual',
      signal: context.signal
        ? AbortSignal.any([context.signal, timeout])
        : timeout,
    });
  } catch {
    // The error itself is not passed on: it may describe the request.
    console.error('GitHub workflow call', { ...log, status: 'no-answer' });
    throw new Error('GitHub gave no answer');
  }
  console.log('GitHub workflow call', { ...log, status: response.status });
  let body: unknown = null;
  try {
    const text = await response.text();
    if (response.ok && text.length <= MAX_BODY_LENGTH) body = JSON.parse(text);
  } catch {
    // The status still counts; a run list without a body is unreadable.
  }
  return { body, status: response.status };
}

type Look = { found: boolean } | { problem: string };

/** Whether GitHub's timer or a manual start already ran on main in this slot. */
async function lookForRun(
  context: ProcessorContext,
  start: WorkflowStart,
  slot: number
): Promise<Look> {
  for (const [call, event] of [
    ['timer-runs', 'schedule'],
    ['manual-runs', 'workflow_dispatch'],
  ] as const) {
    let answer: { body: unknown; status: number };
    try {
      answer = await githubCall(context, start, slot, call);
    } catch {
      return { problem: 'no-answer' };
    }
    if (answer.status !== 200) return { problem: String(answer.status) };
    const list = answer.body as {
      total_count?: unknown;
      workflow_runs?: unknown;
    } | null;
    if (
      !Array.isArray(list?.workflow_runs) ||
      typeof list.total_count !== 'number'
    )
      return { problem: 'unreadable' };
    const found = list.workflow_runs.some(
      (run: { created_at?: unknown; event?: unknown; head_branch?: unknown }) =>
        run?.event === event &&
        run.head_branch === 'main' &&
        typeof run.created_at === 'string' &&
        Date.parse(run.created_at) >= slot
    );
    if (found) return { found };
    // GitHub counts a run that we cannot recognise, so "none" is not proven.
    if (list.total_count > 0) return { problem: 'incomplete' };
  }
  return { found: false };
}

/** Sends the start; returns the mark that says how GitHub answered. */
async function askForRun(
  context: ProcessorContext,
  start: WorkflowStart,
  slot: number,
  attempt: number
) {
  try {
    const { body, status } = await githubCall(context, start, slot, 'start');
    if (status === 200 || status === 204) {
      const id = (body as { workflow_run_id?: unknown } | null)
        ?.workflow_run_id;
      return Number.isSafeInteger(id) ? `started ${id}` : 'started';
    }
    return REFUSALS.has(status)
      ? `refused ${status} attempt ${attempt}`
      : `uncertain ${status}`;
  } catch {
    return 'uncertain no-answer';
  }
}

export async function startWorkflows(
  context: ProcessorContext
): Promise<ProcessorResult> {
  const detail = { asked: 0, failed: 0, present: 0, unclear: 0 };
  const starts = selectedStarts(context.env.GITHUB_WORKFLOW_STARTS);
  if (!starts) {
    console.error('GitHub workflow starts name an unknown workflow');
    return { detail, outcome: 'failed' };
  }
  const marks = await context.pending.list();
  const old = marks.filter((mark) => {
    const slot = Date.parse(/@(\S+)/.exec(mark)?.[1] ?? '');
    return !(slot >= context.now() - MARKS_KEPT_MS);
  });
  if (old.length > 0) await context.pending.settle(old);

  for (const start of starts) {
    // The next tick does the rest, so no start is cut off by the deadline.
    if (context.deadline - context.now() < WORKFLOW_BUDGET_MS) {
      detail.failed++;
      break;
    }
    const slot = latestSlot(start, context.now());
    const prefix = `${start.file}@${isoSlot(slot)} `;
    const states = marks
      .filter((mark) => mark.startsWith(prefix))
      .map((mark) => mark.slice(prefix.length));
    const has = (state: string) =>
      states.some((text) => text.split(' ')[0] === state);
    const record = (state: string) => context.pending.add([prefix + state]);
    const refusals = states.filter((s) => s.startsWith('refused ')).length;
    if (has('started') || has('present') || refusals >= MAX_REFUSALS) continue;

    // Asked earlier without a clear answer: look, but never ask again.
    const asked = has('asking') || has('uncertain');
    if (asked && !has('uncertain')) await record('uncertain interrupted');
    const look = await lookForRun(context, start, slot);
    if ('problem' in look) {
      detail.failed++;
      await record(`unread ${look.problem}`);
      continue;
    }
    if (look.found) {
      detail.present++;
      await record('present');
      continue;
    }
    if (asked) {
      detail.unclear++;
      continue;
    }

    if (!(await context.fence())) return { detail, outcome: 'stopped' };
    await record('asking');
    if (!(await context.pending.list()).includes(`${prefix}asking`)) {
      detail.failed++;
      continue;
    }
    // A stop or resume since the first check: the mark stays, nothing starts.
    if (!(await context.fence())) return { detail, outcome: 'stopped' };
    const answer = await askForRun(context, start, slot, refusals + 1);
    // Stored before "asking" goes, so a crash in between still blocks a start.
    await record(answer);
    if (!answer.startsWith('uncertain'))
      await context.pending.settle([`${prefix}asking`]);
    if (answer.startsWith('started')) detail.asked++;
    else if (answer.startsWith('refused')) detail.failed++;
    else detail.unclear++;
  }
  return {
    detail,
    outcome: detail.failed + detail.unclear > 0 ? 'degraded' : 'ok',
  };
}
