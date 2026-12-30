// Runs after every first attempt of the Test workflow on main, also a failed
// one. If a task failed although a signed result says that the same digest
// passed, reuse stops. This job holds no secret. The signing job only signs
// what is written here.
const fs = require('node:fs');
const path = require('node:path');
const { verdictName } = require('./unit-test-lookup');
const { client } = require('./unit-test-github');
const { checkOffer, lifetimeMs, open } = require('./unit-test-store');
const { work } = require('./unit-test-tasks');

// Joins the evidence of all shards. Each task belongs to exactly one shard.
function joinEvidence(list) {
  const all = new Map();
  for (const { role, results } of list) {
    if (role !== 'main') throw new Error('Evidence is not from main');
    for (const [dir, { digest, code }] of Object.entries(results)) {
      if (all.has(dir)) throw new Error('Two results for ' + dir);
      all.set(dir, { digest, code });
    }
  }
  return all;
}

// Looks for unexpired signed results that a failure on main contradicts.
async function contradictions({ failed, github, publicKey, now }) {
  if (!failed.length) return [];
  const { own, all, complete } = await github.mainArtifacts(verdictName);
  const age = (item) => now - Date.parse(item.created_at);
  if (!complete && !all.some((item) => age(item) > lifetimeMs))
    throw new Error('Not all signed results can be listed');
  const found = [];
  for (const item of own) {
    // An index is uploaded shortly after it is signed.
    if (age(item) > lifetimeMs) continue;
    let content;
    try {
      content = open(await github.download(item, 'index.json'), publicKey, now);
    } catch (error) {
      if (error.message === 'Expired or invalid results') continue;
      throw error;
    }
    for (const { dir, digest } of failed)
      if (content.results[dir]?.digest === digest)
        found.push(`${dir} passed in run ${content.run} with ${digest}`);
  }
  return found;
}

// Compares the fresh results of this run with all signed ones. It needs nothing
// from the recording machines.
async function watch({ evidence, github, publicKey, now }) {
  const all = joinEvidence(evidence);
  for (const [dir, { code }] of all)
    if (!Number.isInteger(code)) throw new Error('No result for ' + dir);
  const failed = [...all]
    .filter(([, { code }]) => code !== 0)
    .map(([dir, { digest }]) => ({ dir, digest }));
  const wrong = await contradictions({ failed, github, publicKey, now });
  if (wrong.length)
    return { good: false, stop: true, reason: wrong.join('; '), results: {} };
  return { good: true, stop: false, reason: '', results: {} };
}

// A new result needs both runs of this commit: fresh in a shard and recorded.
function confirmed(evidence, candidate) {
  const all = joinEvidence(evidence);
  const results = {};
  for (const [dir, result] of Object.entries(candidate.results)) {
    const seen = all.get(dir);
    if (seen?.code === 0 && seen.digest === result.digest)
      results[dir] = result;
  }
  checkOffer(results);
  return results;
}

// Joins what the recording machines offer. One that failed offers nothing.
function joinCandidates(list) {
  const joined = {};
  for (const { results } of list)
    for (const [dir, result] of Object.entries(results)) {
      if (Object.hasOwn(joined, dir)) throw new Error('Offered twice: ' + dir);
      joined[dir] = result;
    }
  return { results: joined };
}

// Reads `<kind>-<machine>.json` of all machines from one folder.
function readAll(folder, kind) {
  const dir = path.join(folder, kind);
  if (!fs.existsSync(dir)) return [];
  const name = new RegExp(`^${kind}-\\d+\\.json$`);
  return fs
    .readdirSync(dir)
    .filter((file) => name.test(file))
    .map((file) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')));
}

async function decide({ folder = work, shards, ...reader }) {
  try {
    const evidence = readAll(folder, 'evidence');
    if (evidence.length !== shards)
      throw new Error('Evidence of some shards is missing');
    const verdict = await watch({ evidence, ...reader });
    if (!verdict.good) return { verdict };
    // The comparison is done. A broken recording only means that there is
    // nothing new to sign.
    try {
      const candidates = readAll(folder, 'candidate');
      verdict.results = confirmed(evidence, joinCandidates(candidates));
      return { verdict, recorded: candidates.length };
    } catch (error) {
      return { verdict, problem: error.message };
    }
  } catch (error) {
    const reason = error.message;
    return { verdict: { good: false, stop: false, reason, results: {} } };
  }
}

// Tells a recording that was left out on purpose from one that failed.
function recording({ note, matrix, recorded, problem }) {
  if (!note) return { failed: true, line: 'Planning the recording failed' };
  if (!matrix) return { failed: false, line: note };
  const machines = JSON.parse(matrix).include.length;
  if (problem) return { failed: true, line: 'Recording failed: ' + problem };
  if (recorded === undefined)
    return { failed: false, line: 'Recordings were not read' };
  const line = `${recorded} of ${machines} recording machines left results`;
  return { failed: recorded !== machines, line };
}

async function main(env) {
  const { verdict, recorded, problem } = await decide({
    shards: Number(env.SHARDS),
    github: client(env.GH_TOKEN),
    publicKey: env.UNIT_TEST_PUBLIC_KEY,
    now: Date.now(),
  });
  const names = Object.keys(verdict.results).join(', ') || 'none';
  const line = verdict.good
    ? 'Unit test watcher: good. To be signed: ' + names
    : 'Unit test watcher: no reuse. ' + verdict.reason;
  const { failed, line: about } = recording({
    note: env.PLAN_NOTE,
    matrix: env.PLAN_MATRIX,
    recorded,
    problem,
  });
  console.log(line + '\n' + about);
  if (!verdict.good)
    console.log('::warning title=Unit test results are not reused::' + line);
  if (failed)
    console.log('::warning title=Unit tests were not recorded::' + about);
  fs.appendFileSync(env.GITHUB_STEP_SUMMARY, line + '\n\n' + about + '\n');
  fs.appendFileSync(env.GITHUB_OUTPUT, 'stop=' + verdict.stop + '\n');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'verdict.json'), JSON.stringify(verdict), {
    flag: 'wx',
  });
}

module.exports = {
  confirmed,
  decide,
  joinCandidates,
  joinEvidence,
  recording,
  watch,
};

if (require.main === module)
  main(process.env).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
