// Runs in the signing job. Signs the watcher's verdict, twice: with the stored
// files for pull requests, and without them as a small index for the watcher.
const fs = require('node:fs');
const path = require('node:path');
const { maxBytes, open, seal } = require('./unit-test-store');

const work = path.join('.turbo', 'unit-tests');

function publish({ env, now = Date.now(), dir = work }) {
  if (
    env.GITHUB_REPOSITORY !== 'tutur3u/platform' ||
    env.GITHUB_EVENT_NAME !== 'push' ||
    env.GITHUB_REF !== 'refs/heads/main' ||
    env.GITHUB_RUN_ATTEMPT !== '1'
  )
    throw new Error('Only the first attempt of a push to main may sign');
  const file = path.join(dir, 'verdict.json');
  if (fs.statSync(file).size > maxBytes) throw new Error('Verdict too large');
  const { good, reason, results } = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (typeof good !== 'boolean' || typeof reason !== 'string')
    throw new Error('Invalid verdict');
  if (!good && Object.keys(results).length)
    throw new Error('Results without a good verdict');
  const common = {
    run: env.GITHUB_RUN_ID,
    commit: env.GITHUB_SHA,
    good,
    reason,
    key: env.SNAPSHOT_SIGNING_KEY,
    now,
  };
  const index = Object.fromEntries(
    Object.entries(results).map(([name, { task, part, digest }]) => [
      name,
      { task, part, digest },
    ])
  );
  for (const [name, content] of [
    ['results.json', results],
    ['index.json', index],
  ]) {
    const sealed = seal({ ...common, results: content });
    // Proves that the public key of the readers belongs to this signing key.
    open(sealed, env.UNIT_TEST_PUBLIC_KEY, now);
    fs.writeFileSync(path.join(dir, name), sealed, { flag: 'wx' });
  }
}

module.exports = { publish };

if (require.main === module) publish({ env: process.env });
