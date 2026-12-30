// Finds main's signed unit test results. Pull requests use it to read them, and
// main uses it to see which results they still find.
const { allowed } = require('./unit-test-inputs');
const { lifetimeMs, open } = require('./unit-test-store');

// Every run's verdict, without files, and the results of runs that recorded any.
const verdictName = 'unit-test-index';
const artifactName = 'unit-test-results';
const stopName = 'unit-test-stop';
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
  const finished = await github.newestFinishedRun();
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

// Main's signed result files, newest first, until every workspace was seen.
// Each one expires by its own time.
async function storedResults({ github, publicKey, now }) {
  const { own } = await github.mainArtifacts(artifactName);
  const recent = own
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
    // A stopped run leaves this mark. Nothing before it counts any more.
    if (!file.content.good) break;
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
