#!/usr/bin/env node
// Decides the Security review check for every open pull request from the
// default branch (security-review-sweep.yaml). Nothing a pull request contains
// can switch it off, and it needs no earlier check, label or signal. The review
// relay only makes a new or dismissed review count sooner.
//
// 1. Partition (the guarantee). Each run first evaluates every open pull
//    request whose number % 8 equals the workflow's run number % 8. The run
//    number grows by one per run, so 8 consecutive run numbers visit every open
//    pull request, at whatever hours GitHub starts them. This holds when each
//    of these runs completes its slice within the budget. A slice that did not
//    gets its next turn 8 run numbers later.
// 2. The rest. The same run then evaluates the other open pull requests, most
//    recently updated first, up to otherPulls. This pass cannot starve the
//    partition, which always runs first.
//
// Membership comes from changed paths (the classifier reads the files API),
// never from the label. The label is only added back when it is missing.
//
// Both passes have a REST call budget sized to their pull requests. It is
// checked before each pull request, so the last one may exceed it. A failed or
// over-budget slice fails the run but never blocks a later slice.
const {
  apiCalls,
  label,
  paginate,
  reclassify,
} = require('./security-review-classification.js');

const slots = 8;
const maxOpenPulls = 3000;
// An estimate for sizing, not a maximum: files, two check lookups, live head,
// reviews, check post, label lookup and post. Long file or review lists take
// more pages.
const callsPerPull = 8;
const otherPulls = 40;

const slotOf = (run) => run % slots;

// The slice starts at a different member each time its turn comes, so a PR that
// exhausts the shared budget cannot starve the same later members every time.
function rotate(slice, run) {
  if (slice.length === 0) return slice;
  const start = Math.floor(run / slots) % slice.length;
  return [...slice.slice(start), ...slice.slice(0, start)];
}

async function visit(repo, pull) {
  const labelled = (pull.labels ?? []).some(({ name }) => name === label);
  await reclassify(
    repo,
    {
      author: pull.user?.login ?? '',
      headSha: pull.head?.sha,
      number: String(pull.number),
    },
    { applyLabels: !labelled, onlyIfChanged: true }
  );
}

async function sweep(repo, { run }) {
  if (!Number.isSafeInteger(run) || run < 0) throw new Error('bad run number');
  const start = apiCalls.counted;
  const used = () => apiCalls.counted - start;
  const open = await paginate(
    `/repos/${repo}/pulls?state=open&sort=created&direction=asc`,
    maxOpenPulls
  );
  if (!open.complete) {
    throw new Error(`more than ${maxOpenPulls} open pull requests`);
  }
  const pulls = open.items.filter(
    (pull) => pull.base?.repo?.full_name === repo
  );
  const slot = slotOf(run);
  const slice = rotate(
    pulls.filter((pull) => pull.number % slots === slot),
    run
  );
  const budget = used() + slice.length * callsPerPull;
  const counts = {
    deferred: 0,
    failed: 0,
    others: 0,
    overBudget: 0,
    partition: 0,
  };

  for (const pull of slice) {
    if (used() >= budget) {
      counts.overBudget += 1;
      console.error(`#${pull.number}: partition call budget exhausted`);
      continue;
    }
    try {
      await visit(repo, pull);
      counts.partition += 1;
    } catch (error) {
      counts.failed += 1;
      console.error(`#${pull.number}: ${error.message}`);
    }
  }

  const updated = (pull) => Date.parse(pull.updated_at ?? '') || 0;
  const others = pulls
    .filter((pull) => pull.number % slots !== slot)
    .sort((a, b) => updated(b) - updated(a) || b.number - a.number);
  const selected = others.slice(0, otherPulls);
  const otherBudget = used() + selected.length * callsPerPull;
  counts.deferred = others.length - selected.length;
  for (const pull of selected) {
    if (used() >= otherBudget) {
      counts.deferred += 1;
      continue;
    }
    try {
      await visit(repo, pull);
      counts.others += 1;
    } catch (error) {
      counts.failed += 1;
      console.error(`#${pull.number}: ${error.message}`);
    }
  }

  console.log(
    `Slot ${slot}/${slots}: ${slice.length} open pull request(s) in the partition, ${counts.partition} evaluated, ${counts.overBudget} over budget; ${counts.others} other(s) evaluated, ${counts.deferred} left for a later run; ${counts.failed} failed; ${used()} API calls.`
  );
  if (counts.failed > 0 || counts.overBudget > 0) {
    throw new Error(
      `${counts.failed} failed and ${counts.overBudget} over-budget pull request(s); later slices are unaffected`
    );
  }
  return { ...counts, calls: used(), slice: slice.length, slot };
}

async function main() {
  const { env } = process;
  const repo = env.GITHUB_REPOSITORY;
  if (!/^[\w.-]+\/[\w.-]+$/u.test(repo ?? '')) {
    throw new Error('bad repository');
  }
  // GitHub counts this workflow's runs, however they start.
  await sweep(repo, { run: Number(env.GITHUB_RUN_NUMBER || Number.NaN) });
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  callsPerPull,
  main,
  otherPulls,
  rotate,
  slotOf,
  slots,
  sweep,
};
