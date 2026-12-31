// Finds main's signed unit test results. Pull requests use it to read them, and
// main uses it to see which results they still find.
const { allowed } = require('./unit-test-inputs');
const { lifetimeMs, open } = require('./unit-test-store');

// Every run's verdict, without files, and the results of runs that recorded any.
const verdictName = 'unit-test-index';
const artifactName = 'unit-test-results';
const stopName = 'unit-test-stop';
// Signed by a run that found a wrong result. Stays when the stop is lifted.
const markName = 'unit-test-mark';
// Longer than results live, so that every run that matters is listed.
const runWindowMs = lifetimeMs + 6 * 60 * 60 * 1000;
// How many result files a reader opens at most. Main records again what is
// further back.
const lookBack = 8;

// A stop stays until a person deletes its artifact.
async function assertNotStopped(github) {
  const stops = await github.mainArtifacts(stopName);
  if (stops.own.length) throw new Error('Reuse was stopped by the watcher');
  // A list that was cut off could hide one.
  if (!stops.complete) throw new Error('Too many stop entries');
}

async function openArtifact({ github, artifact, member, publicKey, now }) {
  const sealed = await github.download(artifact, member);
  const content = open(sealed, publicKey, now);
  const { id, head_sha: commit } = artifact.workflow_run;
  if (content.run !== String(id) || content.commit !== commit)
    throw new Error('Results are from another run');
  return { sealed, content };
}

// The newest finished run may have found a wrong result, or its watcher may
// have failed, so an older verdict does not count.
async function assertGoodVerdict({ github, publicKey, now }) {
  // A run that was replaced while it waited never started.
  const finished = (await github.mainRuns(now - runWindowMs)).find(
    ({ status, conclusion }) =>
      status === 'completed' && conclusion !== 'cancelled'
  );
  if (!finished) throw new Error('No finished run on main');
  const [artifact] = (await github.mainArtifacts(verdictName)).own;
  if (!artifact || artifact.workflow_run.id < finished.id)
    throw new Error(`Run ${finished.id} on main left no verdict`);
  const { content } = await openArtifact({
    github,
    artifact,
    member: 'index.json',
    publicKey,
    now,
  });
  if (!content.good) throw new Error('Watcher: ' + content.reason);
}

// Tells which results may count at all. Every first attempt on main signs a
// verdict. A finished run without one may have found a wrong result and failed
// to leave its mark. Results from before such a run or a mark never count, so
// lifting a stop cannot bring them back.
async function startPoint({ github, now }) {
  const marks = await github.mainArtifacts(markName);
  if (!marks.complete) throw new Error('Too many marks');
  const verdicts = await github.mainArtifacts(verdictName);
  const signed = new Set(verdicts.own.map((item) => item.workflow_run.id));
  const runs = await github.mainRuns(now - runWindowMs);
  const cuts = [
    ...marks.own.map((item) => [item.workflow_run.id, item.created_at]),
    ...runs
      .filter(
        ({ id, status, run_attempt: attempt }) =>
          !signed.has(id) && (status === 'completed' || attempt > 1)
      )
      .map((run) => [run.id, run.updated_at]),
  ];
  const lastRun = Math.max(0, ...cuts.map(([id]) => id));
  const lastTime = Math.max(0, ...cuts.map(([, time]) => Date.parse(time)));
  const listed = new Set(runs.map(({ id }) => id));
  // Runs overlap, so a later run may have signed before the wrong result was
  // found. Both the order of the runs and the time must be right.
  return ({ created_at: created, workflow_run: { id } }) =>
    listed.has(id) && id > lastRun && Date.parse(created) > lastTime;
}

// Main's signed result files, newest first, until every workspace was seen.
// Each one expires by its own time.
async function storedResults({ github, publicKey, now }) {
  const { own } = await github.mainArtifacts(artifactName);
  const counts = await startPoint({ github, now });
  const recent = own
    .filter(counts)
    .filter((item) => now - Date.parse(item.created_at) < lifetimeMs)
    .slice(0, lookBack);
  const files = [];
  const seen = new Set();
  for (const artifact of recent) {
    if (allowed.every((dir) => seen.has(dir))) break;
    let file;
    try {
      file = await openArtifact({
        github,
        artifact,
        member: 'results.json',
        publicKey,
        now,
      });
    } catch (error) {
      if (error.message === 'Expired or invalid results') break;
      throw error;
    }
    if (!file.content.good) throw new Error('Results without a good verdict');
    const dirs = Object.keys(file.content.results);
    if (dirs.some((dir) => !seen.has(dir))) files.push(file);
    for (const dir of dirs) seen.add(dir);
  }
  return files;
}

function describe({ run, commit, issued, results }) {
  return (
    `Unit test results of main run ${run}, commit ${commit}, ` +
    `signed ${new Date(issued).toISOString()}: ` +
    (Object.keys(results).join(', ') || 'none')
  );
}

module.exports = {
  assertNotStopped,
  assertGoodVerdict,
  storedResults,
  describe,
  verdictName,
  lookBack,
};
