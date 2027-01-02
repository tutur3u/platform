import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('a signed Nightly shares its screen by hand, on main alone', async () => {
  const check = await readFile(
    new URL(
      '../../.github/workflows/desktop-nightly-share.yaml',
      import.meta.url
    ),
    'utf8'
  );
  const on = check.split('\non:\n')[1].split('\npermissions:')[0];
  assert.deepEqual(on.match(/^ {2}\w+/gmu), [
    '  workflow_dispatch',
    '  workflow_call',
  ]);
  for (const rule of [
    "github.repository == 'tutur3u/platform'",
    "github.ref == 'refs/heads/main'",
    'github.ref_protected',
    "github.actor == 'vhpx'",
    "github.triggering_actor == 'vhpx'",
  ])
    assert.ok(check.includes(rule), rule);
  assert.match(check, /persist-credentials: false/u);
  // Only the step that opens the app has the key. Of Stable's, the job learns only
  // whether it is missing.
  assert.deepEqual(check.match(/secrets\.\w+(?: == '')?/gu), [
    "secrets.DESKTOP_DOWNLOADS_WRITER == ''",
    'secrets.STABLE_CHECK_AGE_KEY',
  ]);
  for (const [command] of check.matchAll(/^ +run: .+\n(?: {10}.*\n)*/gmu))
    assert.doesNotMatch(command, /\$\{\{/u);
  for (const [, reference] of check.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
  // An app that is not public yet, and its pictures, leave no Mac unlocked.
  assert.deepEqual(check.match(/^ +path: .+$/gmu), [
    '          path: ${{ runner.temp }}/incoming',
    '          path: ${{ runner.temp }}/pictures.age',
  ]);
});
