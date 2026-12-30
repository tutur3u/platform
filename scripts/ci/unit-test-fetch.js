// Runs from main's scripts, before a pull request's tests. Hands over main's
// signed results, or nothing. Nothing means that every test runs.
const fs = require('node:fs');
const path = require('node:path');
const { policy } = require('./turbo-snapshot');
const { client } = require('./unit-test-github');
const {
  assertGoodVerdict,
  assertNotStopped,
  describe,
  storedResults,
} = require('./unit-test-lookup');

async function main(env) {
  const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  if (!policy(env, event)?.startsWith('pr-') || env.GITHUB_RUN_ATTEMPT !== '1')
    throw new Error('Not the first attempt of an own pull request');
  const reader = {
    github: client(env.GH_TOKEN),
    publicKey: env.UNIT_TEST_PUBLIC_KEY,
    now: Date.now(),
  };
  await assertNotStopped(reader.github);
  await assertGoodVerdict(reader);
  const files = await storedResults(reader);
  if (!files.length) throw new Error('No stored results');
  const folder = path.join('.turbo', 'unit-tests', 'results');
  fs.mkdirSync(folder, { recursive: true });
  for (const { sealed, content } of files) {
    fs.writeFileSync(path.join(folder, content.run + '.json'), sealed, {
      flag: 'wx',
    });
    console.log(describe(content));
    fs.appendFileSync(env.GITHUB_STEP_SUMMARY, describe(content) + '\n\n');
  }
}

if (require.main === module)
  main(process.env).catch((error) => {
    console.log('No unit test results are reused: ' + error.message);
  });
