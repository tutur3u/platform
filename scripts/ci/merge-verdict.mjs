#!/usr/bin/env node
// Keeps the "Merge verdict" commit status of every open pull request to main
// and of every merge queue entry up to date. Runs only main's own code and
// reads nothing of a pull request but run results, labels and file names.
// Runbook: apps/docs/build/devops/github-actions-runbook.mdx#merge-verdict
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  DOOR_CONTEXT,
  DOOR_HISTORY,
  DOOR_REF,
  doorState,
  doorText,
} from './main-door-rules.mjs';
import { client } from './merge-verdict-github.mjs';
import {
  CONTEXT,
  evaluatePullRequest,
  evaluateQueueEntry,
  evaluateSecurityReview,
  FULL_PR_CHECKS,
  isReady,
  PR_CHECKS,
  pullsByCommit,
  SECURITY_REVIEW,
  unreadable,
  verdict,
} from './merge-verdict-rules.mjs';

// Also the sparse checkout of the workflow.
export const OWN_FILES = [
  'scripts/ci/main-door-rules.mjs',
  'scripts/ci/merge-verdict.mjs',
  'scripts/ci/merge-verdict-github.mjs',
  'scripts/ci/merge-verdict-rules.mjs',
  'scripts/ci/security-paths.js',
];
const SWEEP_MS = 50_000;
const SLOW_SWEEP_MS = 180_000;
const LOW_BUDGET = 250;
const MAX_ERRORS = 8;
const SECURITY_REVIEW_MS = 10 * 60_000;

const same = (current, next) =>
  current?.state === next.state && current?.description === next.description;

export const createMemory = () => ({
  full: new Map(),
  greens: new Set(),
  security: new Map(),
});

// Fills `full` (check suite ID to whether the run was a full one). Only asked
// once per finished suite: its job names do not change after that.
async function learnFullRuns(github, oid, runs, full) {
  const unknown = runs.filter(
    (run) =>
      run.file === PR_CHECKS &&
      run.status === 'COMPLETED' &&
      !['SKIPPED', 'CANCELLED'].includes(run.conclusion) &&
      !full.has(run.suite)
  );
  if (unknown.length === 0) return;
  const suites = await github.suitesWithCheck(oid, FULL_PR_CHECKS);
  for (const run of unknown) full.set(run.suite, suites.has(run.suite));
}

async function securityVerdict(github, pull, { memory, now, reviewers }) {
  const known = memory.security.get(pull.oid);
  if (known && now - known.at < SECURITY_REVIEW_MS && !known.result)
    return null;
  const exempt =
    reviewers.length === 1 && reviewers[0] === pull.author?.toLowerCase();
  const result = evaluateSecurityReview(
    await github.securityReview(pull, SECURITY_REVIEW, exempt)
  );
  memory.security.set(pull.oid, { at: now, result });
  return result;
}

async function pullVerdict(github, pull, runs, options) {
  if (!isReady(pull) || pull.shared)
    return evaluatePullRequest(pull, [], new Map());
  if (!runs) return unreadable();
  const { memory } = options;
  try {
    await learnFullRuns(github, pull.oid, runs, memory.full);
    const result = evaluatePullRequest(pull, runs, memory.full);
    if (result.state !== 'SUCCESS') return result;
    return (await securityVerdict(github, pull, options)) ?? result;
  } catch (error) {
    options.log(`::warning::#${pull.number} unreadable: ${error.message}`);
    return unreadable();
  }
}

// New runs appear seconds after the event that starts them. A commit turns
// green only when two sweeps in a row see it green.
function settled(pull, next, greens) {
  if (next.state !== 'SUCCESS') {
    greens.delete(pull.oid);
    return next;
  }
  const again = greens.has(pull.oid) || pull.current?.state === 'SUCCESS';
  greens.add(pull.oid);
  return again ? next : verdict('PENDING', 'Waiting: green, looking once more');
}

/** One pass. Returns what the loop needs to decide how to go on. */
export async function sweep(
  github,
  { dry, log, memory = createMemory(), now = Date.now(), reviewers = [], url }
) {
  const view = await github.overview({
    context: CONTEXT,
    doorHistory: DOOR_HISTORY,
    doorRef: DOOR_REF,
    files: OWN_FILES,
  });
  const { door } = doorState(view.doorMarkers, now);
  const byCommit = pullsByCommit(view.pulls);
  const found = await github.runs(
    [...view.entries, ...[...byCommit.values()].filter(isReady)].map(
      (item) => item.oid
    )
  );
  const options = { log, memory, now, reviewers };
  const verdicts = new Map();
  for (const [oid, pull] of byCommit)
    verdicts.set(
      oid,
      settled(
        pull,
        await pullVerdict(github, pull, found.get(oid), options),
        memory.greens
      )
    );
  const commitOf = new Map(view.pulls.map((pull) => [pull.number, pull.oid]));
  const posts = [
    // Queue entries first: they are the ones that can land.
    ...view.entries.map((entry) => ({
      ...entry,
      kind: 'queue entry',
      next: found.get(entry.oid)
        ? evaluateQueueEntry(
            found.get(entry.oid),
            verdicts.get(commitOf.get(entry.number)),
            door
          )
        : unreadable(),
    })),
    ...[...byCommit.values()].map((pull) => ({
      ...pull,
      kind: 'pull request',
      next: verdicts.get(pull.oid),
    })),
  ];
  let unposted = null;
  for (const item of posts) {
    if (same(item.current, item.next)) continue;
    log(
      `${item.kind} #${item.number} ${item.oid.slice(0, 12)}: ${item.next.state} ${item.next.description}`
    );
    if (dry) continue;
    try {
      await github.post(item.oid, CONTEXT, item.next, url);
    } catch (error) {
      log(`::warning::#${item.number} was not updated: ${error.message}`);
      if (item.kind === 'queue entry' || item.current?.state === 'SUCCESS')
        unposted = error;
    }
  }
  // An old green that could not be withdrawn counts as a failed sweep.
  if (unposted) throw unposted;
  return { blobs: view.blobs, door, remaining: view.remaining };
}

/**
 * Fails when nobody has looked for `minutes`. Nothing can land then while the
 * verdict is required, so somebody has to know. A run whose sweeps all fail
 * ends itself as failed within eight minutes.
 */
export async function health(github, { now = Date.now(), minutes = 10 } = {}) {
  const runs = await github.verdictRuns();
  const age = (time) => now - Date.parse(time);
  const ended = runs
    .filter((run) => ['success', 'failure'].includes(run.conclusion))
    .sort((a, b) => age(a.updated_at) - age(b.updated_at))[0];
  const active = runs.find((run) => run.status === 'in_progress');
  if (active) {
    const proven = age(active.run_started_at) > minutes * 60_000;
    if (proven || ended?.conclusion !== 'failure') return;
    throw new Error('The last merge verdict run failed');
  }
  if (
    ended?.conclusion === 'success' &&
    age(ended.updated_at) < minutes * 60_000
  )
    return;
  throw new Error(`No merge verdict run for ${minutes} minutes`);
}

function ownBlobs() {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  return OWN_FILES.map((file) => {
    const content = readFileSync(`${root}${file}`);
    return createHash('sha1')
      .update(`blob ${content.length}\0`)
      .update(content)
      .digest('hex');
  });
}

export async function main(env = process.env, args = process.argv.slice(2)) {
  const once = args.includes('--once');
  const dry = args.includes('--dry');
  const log = (line) => console.log(line);
  const github = client({
    token: env.GITHUB_TOKEN,
    repository: env.GITHUB_REPOSITORY,
  });
  if (args.includes('--health')) return health(github);
  const reviewers = (env.SECURITY_REVIEWERS ?? '')
    .toLowerCase()
    .split(/[\s,]+/u)
    .filter(Boolean);
  const end = Date.now() + Number(env.RUN_MINUTES ?? 300) * 60_000;
  const memory = createMemory();
  const mine = ownBlobs().join();
  let acknowledged;
  let errors = 0;
  do {
    let pause = SWEEP_MS;
    try {
      const { blobs, door, remaining } = await sweep(github, {
        dry,
        log,
        memory,
        reviewers,
        url: env.RUN_URL,
      });
      // The door command waits for this mark: from here on no queue entry
      // gets a green verdict until the door opens again.
      if (door && acknowledged !== door.oid && !dry) {
        const text = verdict('SUCCESS', doorText(door));
        await github.post(door.oid, DOOR_CONTEXT, text, env.RUN_URL);
        acknowledged = door.oid;
      }
      errors = 0;
      // A waiting run takes main's newest code, so leave only when one waits.
      if (!once && blobs.join() !== mine) {
        const runs = await github.verdictRuns();
        if (runs.some((run) => ['pending', 'queued'].includes(run.status))) {
          log('This program changed on main; the waiting run takes over');
          return;
        }
      }
      if (remaining < LOW_BUDGET) pause = SLOW_SWEEP_MS;
    } catch (error) {
      errors += 1;
      log(`::warning::Sweep failed: ${error.message}`);
      if (once || errors >= MAX_ERRORS) throw error;
    }
    if (!once) await sleep(pause);
  } while (!once && Date.now() < end);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
