#!/usr/bin/env node
// Keeps the "Merge verdict" commit status of every open pull request to main
// and of every merge queue entry up to date. Runs only main's own code and
// never reads pull request content beyond run results and labels.
// Runbook: apps/docs/build/devops/github-actions-runbook.mdx#merge-verdict
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { client } from './merge-verdict-github.mjs';
import {
  activeDoor,
  CONTEXT,
  DOOR_CONTEXT,
  DOOR_REF,
  evaluatePullRequest,
  evaluateQueueEntry,
  FULL_PR_CHECKS,
  PR_CHECKS,
  READY_LABEL,
} from './merge-verdict-rules.mjs';

const OWN_FILES = [
  'scripts/ci/merge-verdict.mjs',
  'scripts/ci/merge-verdict-github.mjs',
  'scripts/ci/merge-verdict-rules.mjs',
];
const SWEEP_MS = 40_000;
const SLOW_SWEEP_MS = 180_000;
const LOW_BUDGET = 250;

const same = (current, next) =>
  current?.state === next.state && current?.description === next.description;

// Fills `known` (check suite ID to whether the run was a full one). Only asked
// once per finished suite: its job names do not change after that.
async function learnFullRuns(github, oid, found, known) {
  const unknown = found
    .get(oid)
    .filter(
      (run) =>
        run.file === PR_CHECKS &&
        run.status === 'COMPLETED' &&
        run.conclusion !== 'SKIPPED' &&
        !known.has(run.suite)
    );
  if (unknown.length === 0) return;
  const full = await github.suitesWithCheck(oid, FULL_PR_CHECKS);
  for (const run of unknown) known.set(run.suite, full.has(run.suite));
}

/** One pass. Returns what the loop needs to decide how to go on. */
export async function sweep(
  github,
  { now = Date.now(), url, dry, log, known = new Map() }
) {
  const view = await github.overview({
    context: CONTEXT,
    doorRef: DOOR_REF,
    versionPaths: OWN_FILES,
  });
  const door = activeDoor(view.door, now);
  const needsRuns = view.pulls.filter(
    (pull) => !pull.draft && pull.labels.includes(READY_LABEL)
  );
  const found = await github.runs(
    [...view.entries, ...needsRuns].map((item) => item.oid)
  );
  for (const { oid } of needsRuns)
    await learnFullRuns(github, oid, found, known);
  const pullVerdicts = new Map();
  const posts = [];
  for (const pull of view.pulls) {
    const next = evaluatePullRequest(pull, found.get(pull.oid) ?? [], known);
    pullVerdicts.set(pull.number, next);
    posts.push({ ...pull, next, kind: 'pull request' });
  }
  const entries = view.entries.map((entry) => ({
    ...entry,
    kind: 'queue entry',
    next: evaluateQueueEntry(
      found.get(entry.oid),
      pullVerdicts.get(entry.number),
      door
    ),
  }));
  // Queue entries first: they are the ones that can land.
  let failures = 0;
  for (const item of [...entries, ...posts]) {
    if (same(item.current, item.next)) continue;
    log(
      `${item.kind} #${item.number} ${item.oid.slice(0, 12)}: ${item.next.state} ${item.next.description}`
    );
    if (dry) continue;
    try {
      await github.post(item.oid, CONTEXT, item.next, url);
    } catch (error) {
      failures += 1;
      log(`::warning::#${item.number} was not updated: ${error.message}`);
      if (item.kind === 'queue entry') throw error;
    }
  }
  return { door, failures, remaining: view.remaining, version: view.version };
}

export async function main(env = process.env, args = process.argv.slice(2)) {
  const once = args.includes('--once');
  const dry = args.includes('--dry');
  const log = (line) => console.log(line);
  const github = client({
    token: env.GITHUB_TOKEN,
    repository: env.GITHUB_REPOSITORY,
  });
  const end = Date.now() + Number(env.RUN_MINUTES ?? 300) * 60_000;
  const known = new Map();
  let version;
  let acknowledged;
  let errors = 0;
  do {
    let pause = SWEEP_MS;
    try {
      const result = await sweep(github, { url: env.RUN_URL, dry, log, known });
      errors = 0;
      // The door command waits for this mark: from here on no queue entry
      // gets a green verdict until the door opens again.
      if (result.door && acknowledged !== result.door.oid && !dry) {
        await github.post(
          result.door.oid,
          DOOR_CONTEXT,
          {
            state: 'SUCCESS',
            description: `Main is closed until ${result.door.until}`,
          },
          env.RUN_URL
        );
        acknowledged = result.door.oid;
      }
      version ??= result.version;
      // The next run waits in the same concurrency group with the new code.
      if (version !== result.version) {
        log('This program changed on main; the next run takes over');
        return;
      }
      if (result.remaining < LOW_BUDGET) pause = SLOW_SWEEP_MS;
    } catch (error) {
      errors += 1;
      log(`::warning::Sweep failed: ${error.message}`);
      if (once || errors >= 10) throw error;
    }
    if (!once) await sleep(pause);
  } while (!once && Date.now() < end);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
