// Shows on a clean Linux runner that results of main are reused and that planted
// errors are still found. `fetch` takes main's signed results from GitHub's copy,
// so nothing here needs a secret. `prove` hands them to the same signature check
// and the same script that `ttr cache type-check` uses.
//
// This does not cover the cache Worker, its sign-in, its stop and age limit, or
// the ttr command around the check.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { stripVTControlCharacters } = require('node:util');

const script = path.join(__dirname, 'turbo-machine-check.js');
const maxBytes = 96 * 1024 * 1024;

// The renamed export leaves the dependency itself correct, so only a check of
// its dependent can find the error.
const dependency = {
  workspace: 'packages/vault-crypto',
  dependent: 'apps/vault-witness',
  file: 'packages/vault-crypto/src/index.ts',
  edit: (text) => text.replace('  verifyKeyLog,', '  verifyKeyLog as planted,'),
  error: /src\/vault-state\.ts\b.*error TS\d+: .*verifyKeyLog/,
};
const direct = {
  workspace: 'apps/vault-witness',
  file: 'apps/vault-witness/src/vault-state.ts',
  edit: (text) => text + "\nexport const planted: number = 'planted';\n",
  error: /src\/vault-state\.ts\b.*error TS2322: /,
};

function verifier() {
  return import('../../packages/sdk/src/cli/shared-cache-snapshot.ts');
}

// The newest results of main that have a good verdict of the reuse watch.
async function fetchResults(env, file, options = {}) {
  const { send = fetch, unzip } = options;
  const artifacts = require('./turbo-snapshot-artifact');
  const { goodRuns } = require('./turbo-snapshot-watch');
  const request = artifacts.client(env.GH_TOKEN, send);
  const good = await goodRuns(request);
  const list = await request(
    artifacts.api + '?per_page=30&name=turbo-snapshot-type-check'
  );
  if (!list.ok) throw new Error('GitHub answered ' + list.status);
  const inventory = JSON.parse(
    (await artifacts.readBounded(list, 1024 * 1024)).toString('utf8')
  );
  const found = inventory.artifacts?.find(
    (entry) =>
      artifacts.fromMain(entry) &&
      entry.size_in_bytes <= maxBytes &&
      good.has(entry.workflow_run.id)
  );
  if (!found) throw new Error('Main has no results with a good verdict');
  const response = await request(
    artifacts.api + '/' + Number(found.id) + '/zip'
  );
  if (!response.ok) throw new Error('GitHub answered ' + response.status);
  const zip = await artifacts.readBounded(response, maxBytes);
  const data = artifacts.readMember(zip, 'snapshot.json', maxBytes, unzip);
  const { id: run } = found.workflow_run;
  const { verifySnapshot } = options.verifier ?? (await verifier());
  const { commit } = verifySnapshot(data, run);
  fs.writeFileSync(file, JSON.stringify({ run, data: data.toString('utf8') }));
  return { run, commit };
}

function runCheck(cwd, input) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [script], {
    cwd,
    input,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  process.stdout.write(stdout + stderr);
  return { status, output: stripVTControlCharacters(stdout + stderr) };
}

function expectThat(condition, message) {
  if (!condition) throw new Error('Not proved: ' + message);
}

const partly = ({ output }) => !output.includes('Checking everything');

function reused({ status, output }, commit) {
  const found = new RegExp(
    "Reused from main's Linux check of " + commit + ': (\\d+) of (\\d+)'
  ).exec(output);
  expectThat(
    status === 0 && partly({ output }) && Number(found?.[1]) > 0,
    'an unchanged checkout reuses results'
  );
  return found[1] + ' of ' + found[2];
}

// Plants one error, runs the check and always puts the file back.
function planted(plant, cwd, check) {
  const file = path.join(cwd, plant.file);
  const before = fs.readFileSync(file, 'utf8');
  const after = plant.edit(before);
  expectThat(after !== before, 'the error could be planted in ' + plant.file);
  try {
    fs.writeFileSync(file, after);
    return check();
  } finally {
    fs.writeFileSync(file, before);
  }
}

async function prove(options) {
  const { cwd, run, data, say, check = runCheck } = options;
  const { verifySnapshot } = options.verifier ?? (await verifier());
  const { commit, results } = verifySnapshot(data, run);
  const changed = JSON.parse(data.toString('utf8'));
  changed.index.body = changed.index.body.replace(commit, '0'.repeat(40));
  let refused = false;
  try {
    verifySnapshot(Buffer.from(JSON.stringify(changed)), run);
  } catch {
    refused = true;
  }
  expectThat(refused, 'changed results are refused');
  say('Changed results are refused.');

  // Without these results the checks below would run anyway and prove nothing.
  for (const dir of [dependency.workspace, dependency.dependent])
    expectThat(results[dir], 'main has a result for ' + dir);
  const again = () => check(cwd, JSON.stringify({ commit, results, run }));

  const first = reused(again(), commit);
  say('Unchanged checkout of ' + commit + ': reused ' + first + '.');
  for (const [name, plant] of [
    ['An uncommitted error', direct],
    ['An error caused by a dependency', dependency],
  ]) {
    const result = planted(plant, cwd, again);
    expectThat(
      result.status !== 0 && partly(result) && plant.error.test(result.output),
      name + ' is found'
    );
    say(name + ' is found.');
  }
  // What a check leaves behind must not end the reuse on a machine.
  const last = reused(again(), commit);
  expectThat(first === last, 'a second unchanged run reuses as much');
  say('Unchanged again: reused ' + last + '.');
}

module.exports = { dependency, direct, fetchResults, prove };

async function main(env, command) {
  const file = path.join(env.RUNNER_TEMP, 'main-results.json');
  if (command === 'fetch') {
    const { run, commit } = await fetchResults(env, file);
    fs.appendFileSync(env.GITHUB_OUTPUT, 'commit=' + commit + '\n');
    console.log('Results of run ' + run + ', commit ' + commit);
  } else if (command === 'prove') {
    const { run, data } = JSON.parse(fs.readFileSync(file, 'utf8'));
    await prove({
      cwd: path.resolve(__dirname, '../..'),
      run,
      data: Buffer.from(data),
      say(line) {
        console.log(line);
        fs.appendFileSync(env.GITHUB_STEP_SUMMARY, '- ' + line + '\n');
      },
    });
  } else throw new Error('Unknown command');
}

if (require.main === module)
  main(process.env, process.argv[2]).catch((error) => {
    console.error('::error title=Reuse not proved::' + error.message);
    process.exitCode = 1;
  });
