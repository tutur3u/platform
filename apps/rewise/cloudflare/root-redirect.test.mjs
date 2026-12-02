import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runtimeOutcomeFailure } from '../../../scripts/start-bridge-codemod/runtime-outcome.mjs';
import { MIRA_HOME } from './mira-redirect.mjs';

test('the root runtime expectation is the Mira redirect', async () => {
  const routes = JSON.parse(
    await readFile(
      new URL('../start-bridge.routes.json', import.meta.url),
      'utf8'
    )
  );
  const source = await readFile(
    new URL('./native-built-worker.runtime.mjs', import.meta.url),
    'utf8'
  );
  const workflow = await readFile(
    new URL(
      '../../../.github/workflows/rewise-cloudflare.yaml',
      import.meta.url
    ),
    'utf8'
  );
  const expected = routes.runtime['/'];
  assert.deepEqual(expected, { redirect: MIRA_HOME });
  assert.match(
    source,
    /const EXPECTED = \{ ['"]\/['"]: \{ redirect: ['"]https:\/\/tuturuuu\.com\/mira['"] \} \};/u
  );
  // The pre-seal doctor requires the exact Mira location, not an auth path.
  assert.match(
    workflow,
    /pre-seal-doctor\.mjs rewise apps\/rewise rewise\.tuturuuu\.com "\$SOURCE_SHA" --expect-location https:\/\/tuturuuu\.com\/mira\n/u
  );
  const outcome = {
    path: '/',
    expected,
    origin: 'https://rewise.tuturuuu.com',
  };
  assert.equal(
    runtimeOutcomeFailure({ ...outcome, status: 308, location: MIRA_HOME }),
    null
  );
  assert.ok(runtimeOutcomeFailure({ ...outcome, status: 200 }));
  assert.ok(
    runtimeOutcomeFailure({ ...outcome, status: 308, location: '/mira' })
  );
  assert.ok(
    runtimeOutcomeFailure({
      ...outcome,
      status: 307,
      location: 'https://tuturuuu.com/login',
    })
  );
});
