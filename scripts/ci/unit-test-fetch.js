// Runs from main's scripts, before a pull request's tests. Hands over main's
// newest signed results, or nothing. Nothing means that every test runs.
const fs = require('node:fs');
const path = require('node:path');
const { policy } = require('./turbo-snapshot');
const { client } = require('./unit-test-github');
const { open } = require('./unit-test-store');

const artifactName = 'unit-test-results';
const stopName = 'unit-test-stop';

async function newestResults({ github, publicKey, now = Date.now() }) {
  // A stop stays until a person deletes its artifact. A list that was cut off
  // could hide one.
  const stops = await github.mainArtifacts(stopName);
  if (stops.own.length) throw new Error('Reuse was stopped by the watcher');
  if (!stops.complete) throw new Error('Too many stop entries');
  const finished = await github.newestFinishedRun();
  if (!finished) throw new Error('No finished run on main');
  const [artifact] = (await github.mainArtifacts(artifactName)).own;
  // Older results do not count: the newest run may have found a wrong one, or
  // its watcher may have failed.
  if (!artifact || artifact.workflow_run.id < finished.id)
    throw new Error(`Run ${finished.id} on main left no watcher result`);
  const sealed = await github.download(artifact, 'results.json');
  const content = open(sealed, publicKey, now);
  if (
    content.run !== String(artifact.workflow_run.id) ||
    content.commit !== artifact.workflow_run.head_sha
  )
    throw new Error('Results are from another run');
  if (!content.good) throw new Error('Watcher: ' + content.reason);
  return { sealed, content };
}

function describe({ run, commit, issued, results }) {
  return (
    `Unit test results of main run ${run}, commit ${commit}, ` +
    `signed ${new Date(issued).toISOString()}: ` +
    (Object.keys(results).join(', ') || 'none')
  );
}

async function main(env) {
  const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  if (!policy(env, event)?.startsWith('pr-') || env.GITHUB_RUN_ATTEMPT !== '1')
    throw new Error('Not the first attempt of an own pull request');
  const { sealed, content } = await newestResults({
    github: client(env.GH_TOKEN),
    publicKey: env.UNIT_TEST_PUBLIC_KEY,
  });
  const file = path.join('.turbo', 'unit-tests', 'results.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, sealed, { flag: 'wx' });
  console.log(describe(content));
  fs.appendFileSync(env.GITHUB_STEP_SUMMARY, describe(content) + '\n');
}

module.exports = { newestResults, describe, artifactName, stopName };

if (require.main === module)
  main(process.env).catch((error) => {
    console.log('No unit test results are reused: ' + error.message);
  });
