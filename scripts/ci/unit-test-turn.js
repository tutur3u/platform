// Runs first in the planning job on main. Recording needs extra machines, so
// only some runs of main record, and none does while a release or a landing
// waits for a machine. The tests, the watcher and its signed verdict do not
// depend on this: they are part of every run.
const fs = require('node:fs');
const { client } = require('./unit-test-github');

// One of this many runs on main records.
const recordEvery = 4;
// Runs are counted from midnight and noon UTC, so that one list holds them all.
const countedMs = 12 * 60 * 60 * 1000;
const maxListed = 100;
// More open releases and landings than this are not looked at one by one.
const maxOpen = 25;
const looks = 3;
const pauseMs = 20 * 1000;

// A job output holds one line.
const leftOut = (reason) =>
  'Recording left out on purpose: ' + reason.replace(/\s+/g, ' ');

// Counting needs no memory of earlier runs, so runs that start together cannot
// all take the same turn. Returns why this run does not record.
async function otherTurn({ github, run, now }) {
  const runs = await github.mainRuns(now - (now % countedMs));
  if (runs.length >= maxListed || !runs.some(({ id }) => id === run))
    throw new Error('cannot count the runs on main');
  const place = runs.filter(({ id }) => id < run).length % recordEvery;
  return place
    ? leftOut(`run ${place + 1} of ${recordEvery}, only the first records`)
    : undefined;
}

// Releases have many workflows. Their triggers tell them apart from ordinary
// checks of branches and of main, also when a new workflow is added.
function isReleaseOrLanding({ event, head_branch: branch }) {
  if (event.startsWith('pull_request')) return false;
  if (event !== 'push') return true;
  return /^(?:land\/|release-please--|production$)/.test(branch ?? '');
}

async function waiting(github) {
  const open = (await github.openRuns()).filter(isReleaseOrLanding);
  if (open.length > maxOpen)
    throw new Error('too many open releases and landings');
  const jobs = await Promise.all(open.map(({ id }) => github.jobs(id)));
  return jobs
    .flat()
    .find(
      ({ status, labels }) =>
        status === 'queued' && labels.some((label) => /^ubuntu/.test(label))
    );
}

// Returns why this run must not record now. A job also waits for a few seconds
// when machines are free, so this looks again before it gives up.
async function machinesNeeded({
  github,
  pause = () => new Promise((resolve) => setTimeout(resolve, pauseMs)),
}) {
  try {
    for (let look = 1; ; look++) {
      const job = await waiting(github);
      if (!job) return undefined;
      if (look === looks)
        return leftOut('a release or landing waits for a machine');
      await pause();
    }
  } catch (error) {
    return leftOut('cannot tell whether a release waits: ' + error.message);
  }
}

async function main(env) {
  let note;
  try {
    note = await otherTurn({
      github: client(env.GH_TOKEN),
      run: Number(env.GITHUB_RUN_ID),
      now: Date.now(),
    });
  } catch (error) {
    note = leftOut(error.message);
  }
  console.log(note ?? 'This run may record');
  fs.appendFileSync(
    env.GITHUB_OUTPUT,
    note ? `note=${note}\n` : 'record=true\n'
  );
}

module.exports = { otherTurn, machinesNeeded, recordEvery };

if (require.main === module)
  main(process.env).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
