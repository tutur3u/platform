// Stores main's signed Type Check results, unless main's earlier runs leave a
// doubt at that moment. The job waits for this run's own verdict, but a stop or
// an unwatched run can appear while it waits.
const fs = require('node:fs');
const { client } = require('./turbo-snapshot-artifact');
const { goodRuns } = require('./turbo-snapshot-watch');
const { allowed, snapshotFile, write } = require('./turbo-snapshot-writer');

// Returns the answer of `write`, or 'held' with the reason. The current run is
// still going, so goodRuns judges the finished runs before it.
async function send(env, event, file, request = fetch) {
  if (!allowed(env, event)) return { result: 'refused' };
  try {
    await goodRuns(client(env.GH_TOKEN, request));
  } catch (error) {
    return { result: 'held', reason: error.message };
  }
  return { result: await write(env, event, file, request) };
}

module.exports = { send };

async function main(env) {
  const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const { result, reason } = await send(env, event, snapshotFile);
  if (result === 'stored')
    fs.appendFileSync(env.GITHUB_OUTPUT, 'stored=true\n');
  if (result === 'held')
    console.log('::warning title=Shared cache::Nothing written. ' + reason);
  if (result === 'refused')
    console.log('::warning title=Shared cache::The write was refused.');
  console.log('Shared cache: ' + result + '.');
}

// A write may fail with an error that describes its request and credentials.
if (require.main === module)
  main(process.env).catch(() =>
    console.log('::warning title=Shared cache::Unavailable. Nothing written.')
  );
