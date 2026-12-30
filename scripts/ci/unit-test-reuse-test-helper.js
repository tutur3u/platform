// Shared fixtures of the unit test reuse tests: signed results and a stand-in
// for GitHub.
const { generateKeyPairSync } = require('node:crypto');
const { missing } = require('./unit-test-plan');
const { seal } = require('./unit-test-store');

const pair = generateKeyPairSync('ed25519');
const key = pair.privateKey.export({ format: 'pem', type: 'pkcs8' });
const publicKey = pair.publicKey.export({ format: 'pem', type: 'spki' });
const now = Date.parse('2026-01-02T00:00:00Z');
const commit = 'c'.repeat(40);
const one = '1'.repeat(64);
const two = '2'.repeat(64);
const cite = 'packages/cite';
const result = (digest = one, files = { 'clover.xml': '<x/>' }) => ({
  task: 'test',
  part: '1/1',
  digest,
  files,
});
const sealed = (changes = {}) =>
  Buffer.from(
    seal({
      run: 50,
      commit,
      good: true,
      reason: '',
      results: { [cite]: result() },
      key,
      now,
      ...changes,
    })
  );

const entry = (id, changes = {}) => ({
  id,
  name: 'unit-test-results',
  expired: false,
  created_at: new Date(now).toISOString(),
  workflow_run: {
    id,
    head_branch: 'main',
    head_sha: commit,
    repository_id: 1,
    head_repository_id: 1,
  },
  ...changes,
});
// Every listed run signed a verdict unless `runs` says otherwise.
const run = (id, changes = {}) => ({
  id,
  status: 'completed',
  conclusion: 'success',
  run_attempt: 1,
  updated_at: new Date(now).toISOString(),
  ...changes,
});
const github = ({
  stops = [],
  marks = [],
  verdicts,
  results = [entry(50)],
  runs = [run(50)],
  data,
}) => ({
  mainArtifacts: async (name) => ({
    own: {
      'unit-test-stop': stops,
      'unit-test-mark': marks,
      'unit-test-index': verdicts ?? results,
      'unit-test-results': results,
    }[name],
    all: [],
    complete: true,
  }),
  mainRuns: async () => runs,
  download: async () => data ?? sealed(),
});

const apis = 'packages/apis';
const hour = 60 * 60 * 1000;
// Signed files of several runs, newest first: [run, age in hours, changes].
const ago = (hours) => new Date(now - hours * hour).toISOString();
function history(runs, options = {}) {
  const files = new Map(
    runs.map(([id, age, changes]) => [
      id,
      sealed({ run: id, now: now - age * hour, ...changes }),
    ])
  );
  const opened = [];
  return {
    ...github({
      results: runs.map(([id, age]) => entry(id, { created_at: ago(age) })),
      runs: runs.map(([id, age]) => run(id, { updated_at: ago(age) })),
      ...options,
    }),
    opened,
    download: async ({ id }) => {
      opened.push(id);
      return files.get(id);
    },
  };
}
const only = (dir, digest) => ({ results: { [dir]: result(digest) } });
const digests = new Map([
  [cite, { name: 'cite', digest: one }],
  [apis, { name: 'apis', digest: one }],
]);
const toRecord = (source, at = now) =>
  missing({ digests, github: source, publicKey, now: at, log: () => {} });

module.exports = {
  ago,
  apis,
  cite,
  commit,
  entry,
  github,
  history,
  hour,
  key,
  now,
  one,
  only,
  publicKey,
  result,
  run,
  sealed,
  toRecord,
  two,
};
