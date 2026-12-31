#!/usr/bin/env node
// Starts one workflow from a fixed list on main when GitHub's own timer missed
// it. .github/workflows/timer-starter.yaml runs this in three steps:
//   choose  pick the first entry whose slot has no run and no mark yet
//   (the workflow uploads a small artifact as the mark of that slot)
//   start   check that the mark is stored, then ask GitHub once
//
// The mark exists before the request, so a lost answer or a crash is never
// followed by a second start: a slot with a mark is closed. A refused or
// uncertain start fails the run and is not tried again; the next slot is new.
// Older slots are dropped, because each workflow works from the current main.
//
// Nothing from the run that woke the workflow is read here.
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const REPOSITORY = 'tutur3u/platform';
const API = `https://api.github.com/repos/${REPOSITORY}/actions`;
const HOUR_MS = 60 * 60_000;
const TIMEOUT_MS = 20_000;
const MARK_PAGES = 5;

// Only workflows that release nothing and take no input. The last one writes
// one public file about the releases, for Admin's "Scheduled releases" view. The times are those in
// their files, in UTC. The first entry that is due wins, so the hourly ones are
// last. Not security-checks.yaml: release checks accept a manual run on main as
// evidence for its commit (scripts/ci/beta-release.mjs).
//
// GitHub's own timer gets `wait` minutes first, so that a slot does not run
// twice. In December 2026 it started the daily three 3 to 8 hours late.
export const STARTS = Object.freeze(
  [
    { file: 'desktop-staged-cleanup.yaml', hour: 18, minute: 15, wait: 540 },
    { file: 'route-permissions.yaml', hour: 20, minute: 0, wait: 540 },
    { file: 'security-scan.yaml', hour: 20, minute: 15, wait: 540 },
    { file: 'security-review-sweep.yaml', hour: null, minute: 30, wait: 20 },
    { file: 'release-schedule-status.yaml', hour: null, minute: 0, wait: 10 },
  ].map(Object.freeze)
);

/** The newest slot whose wait is over, as an ISO time. */
export function dueSlot({ hour, minute, wait }, now) {
  const latest = now - wait * 60_000;
  const slot = new Date(latest);
  slot.setUTCMinutes(minute, 0, 0);
  if (hour !== null) slot.setUTCHours(hour);
  const step = hour === null ? HOUR_MS : 24 * HOUR_MS;
  const time = slot.getTime() > latest ? slot.getTime() - step : slot.getTime();
  return new Date(time).toISOString().replace('.000Z', 'Z');
}

/** Artifact names may not contain a colon. */
export function markName(file, slot) {
  return `timer-start-${file}-${slot.replaceAll(':', '')}`;
}

async function read(path, { fetch, token }) {
  const response = await fetch(`${API}/${path}`, {
    headers: headers(token),
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status !== 200) {
    throw new Error(`GitHub answered ${response.status} for ${path}`);
  }
  return response.json();
}

function headers(token) {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'User-Agent': 'timer-starter',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

function listOf(answer, key) {
  const items = answer?.[key];
  if (!Array.isArray(items) || !Number.isSafeInteger(answer.total_count)) {
    throw new Error(`GitHub sent an unreadable list of ${key}`);
  }
  return items;
}

/** Whether the timer or a manual start already ran on main for this slot. */
async function hasRun(file, slot, github) {
  for (const event of ['schedule', 'workflow_dispatch']) {
    const query = new URLSearchParams({
      branch: 'main',
      created: `>=${slot}`,
      event,
      per_page: '20',
    });
    const answer = await read(`workflows/${file}/runs?${query}`, github);
    const runs = listOf(answer, 'workflow_runs');
    const known = runs.some(
      (run) =>
        run?.event === event &&
        run.head_branch === 'main' &&
        Date.parse(run.created_at) >= Date.parse(slot)
    );
    if (known) return true;
    // GitHub counts a run that we cannot recognise: "none" is not proven.
    if (answer.total_count > 0) {
      throw new Error(`GitHub sent an incomplete run list for ${file}`);
    }
  }
  return false;
}

/**
 * IDs of the runs that marked this slot. Any pull request can upload an
 * artifact with any name, so only runs of this repository's main count.
 */
async function markedBy(file, slot, github) {
  const name = markName(file, slot);
  const runs = [];
  let seen = 0;
  for (let page = 1; page <= MARK_PAGES; page++) {
    const query = new URLSearchParams({ name, page, per_page: '100' });
    const answer = await read(`artifacts?${query}`, github);
    const artifacts = listOf(answer, 'artifacts');
    seen += artifacts.length;
    for (const artifact of artifacts) {
      const run = artifact?.workflow_run;
      if (
        artifact?.name === name &&
        run?.head_branch === 'main' &&
        run.repository_id === github.repositoryId &&
        run.head_repository_id === github.repositoryId
      ) {
        runs.push(run.id);
      }
    }
    if (seen >= answer.total_count) return runs;
    if (artifacts.length === 0) break;
  }
  if (runs.length > 0) return runs;
  throw new Error(`GitHub sent an incomplete list of marks for ${name}`);
}

/**
 * The first entry to start now, or null, and the entries whose answers could
 * not be read. Those are never started, and they do not block the others.
 */
export async function choose({ log = console.log, now, ...github }) {
  const unread = [];
  for (const entry of STARTS) {
    const slot = dueSlot(entry, now);
    try {
      if (await isDue(entry.file, slot, github, log)) {
        const mark = markName(entry.file, slot);
        return { next: { file: entry.file, mark, slot }, unread };
      }
    } catch (error) {
      log(`${entry.file}: ${error.message}`);
      unread.push(entry.file);
    }
  }
  return { next: null, unread };
}

async function isDue(file, slot, github, log) {
  if (await hasRun(file, slot, github)) {
    log(`${file}: ran since ${slot}`);
    return false;
  }
  if ((await markedBy(file, slot, github)).length > 0) {
    log(`${file}: already asked for ${slot}, not repeated`);
    return false;
  }
  // Someone switched the workflow off; that is their decision.
  const { state } = await read(`workflows/${file}`, github);
  if (state !== 'active') {
    log(`${file}: switched off in GitHub (${state})`);
    return false;
  }
  return true;
}

function failForUnread(names) {
  if (names) throw new Error(`Could not be read, not started: ${names}`);
}

/** Asks GitHub once. Returns only when GitHub accepted the start. */
export async function start({ file, runId, slot, ...github }) {
  if (
    !STARTS.some((entry) => entry.file === file) ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:00Z$/u.test(slot)
  ) {
    throw new Error('This start is not on the list');
  }
  const marks = await markedBy(file, slot, github);
  if (marks.length !== 1 || marks[0] !== runId) {
    throw new Error(
      `${file}: this run does not hold the only mark for ${slot}`
    );
  }
  let status;
  try {
    const response = await github.fetch(`${API}/workflows/${file}/dispatches`, {
      body: JSON.stringify({ ref: 'main' }),
      headers: {
        ...headers(github.token),
        'Content-Type': 'application/json',
      },
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = response.status;
  } catch {
    throw new Error(
      `${file}: uncertain start for ${slot}, no answer; look for the run, it is not repeated`
    );
  }
  if (status === 200 || status === 204) return;
  const kind =
    status >= 400 && status < 500 && status !== 408 ? 'refused' : 'uncertain';
  throw new Error(
    `${file}: ${kind} start for ${slot}, GitHub answered ${status}; it is not repeated`
  );
}

async function main([command, ...rest], env) {
  const github = {
    fetch: globalThis.fetch,
    repositoryId: Number(env.GITHUB_REPOSITORY_ID),
    token: env.GH_TOKEN,
  };
  if (
    rest.length > 0 ||
    env.GITHUB_REPOSITORY !== REPOSITORY ||
    env.GITHUB_REF !== 'refs/heads/main' ||
    !github.token
  ) {
    throw new Error('The timer starter runs only on main of its repository');
  }
  if (command === 'choose') {
    const { next, unread } = await choose({ ...github, now: Date.now() });
    if (!next) return failForUnread(unread.join(', '));
    console.log(`${next.file}: no run since ${next.slot}`);
    appendFileSync(
      env.GITHUB_OUTPUT,
      `file=${next.file}\nslot=${next.slot}\nmark=${next.mark}\nunread=${unread.join(', ')}\n`
    );
  } else if (command === 'start') {
    const { START_FILE: file, START_SLOT: slot } = env;
    await start({ ...github, file, runId: Number(env.GITHUB_RUN_ID), slot });
    console.log(`${file}: started for ${slot}`);
    failForUnread(env.START_UNREAD);
  } else {
    throw new Error('Usage: timer-starter.mjs choose|start');
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await main(process.argv.slice(2), process.env);
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
  }
}
