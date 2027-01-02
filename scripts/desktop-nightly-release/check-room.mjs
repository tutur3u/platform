// Usage: check-room.mjs, with NO_WRITER and GH_TOKEN, in a job of ENVIRONMENT
//        check-room.mjs runs, with GH_TOKEN, anywhere else: looks at the runs only
// Nightly's checks open the finished app with the key of Stable's checks. They
// stop while Stable works there, or while the key that writes its downloads is
// kept there. Nothing here ever waits, because Stable waits for Nightly's runs.
// Start a new run afterwards.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { githubReader } from '../desktop-line/canary.mjs';

export const ENVIRONMENT = 'desktop-stable-check';
/** Every other workflow with a job there. A test compares them with the files. */
export const OTHERS = [
  'desktop-intel-beta.yaml',
  'desktop-stable-offer.yaml',
  'desktop-stable-one-off.yaml',
  'desktop-stable-place.yaml',
  'desktop-stable-promotion.yaml',
  'desktop-stable-publish.yaml',
  'desktop-stable-recheck.yaml',
];

/** `noWriter` only says whether the key is missing, and never holds it. */
export async function assertFree(noWriter, read) {
  assert.equal(noWriter, 'true', 'The key for Stable downloads is still there');
  await assertNoRun(read);
}

export async function assertNoRun(read) {
  for (const name of OTHERS) {
    const { workflow_runs: runs, total_count: count } = await read(
      `actions/workflows/${name}/runs?per_page=100`
    );
    assert.equal(runs.length, Math.min(count, 100), `Runs missing: ${name}`);
    for (const { status } of runs)
      assert.equal(status, 'completed', `Not finished: ${name}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { NO_WRITER, GH_TOKEN } = process.env;
  const [mode, ...more] = process.argv.slice(2);
  assert.ok([undefined, 'runs'].includes(mode) && !more.length, 'Unknown word');
  const read = githubReader(GH_TOKEN);
  await (mode ? assertNoRun(read) : assertFree(NO_WRITER, read));
  console.log('Stable uses nothing there');
}
