import assert from 'node:assert/strict';
import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  assertFresh,
  run,
  Started,
} from '../../../desktop-canary/signed-use/mac.mjs';
import { TARGET, assertStopped } from '../../../desktop-stable/made-up.mjs';
import { inspectNative } from '../pair.mjs';

assert.equal(process.arch, 'x64');
assert.equal(process.env.RUNNER_ARCH, 'X64');
assert.equal(TARGET.app, '/Applications/Tuturuuu.app');
assertFresh(TARGET);
const built = join(
  process.env.RUNNER_TEMP,
  'beta/apps/desktop/app/release/mac/Tuturuuu.app'
);
run('ditto', built, TARGET.app);
const contents = join(TARGET.app, 'Contents');
inspectNative(contents, 'Tuturuuu', (file) => {
  assert(lstatSync(file).isFile());
  return run('lipo', '-archs', file).trim();
});
const archive = readFileSync(join(contents, 'Resources/app.asar'));
for (const expected of [
  'tuturuuu.com/download',
  'macOS Keychain',
  'Chuỗi khóa macOS',
  '113635.100.6.1.13] exists',
])
  assert(archive.includes(expected), expected);
for (const forbidden of ['native/releases.json', 'latest/releases.json'])
  assert(!archive.includes(forbidden), forbidden);
for (let launch = 1; launch <= 2; launch++) {
  const app = await Started.open(TARGET);
  const closed = 'Tuturuuu could not confirm that this app is genuine';
  if (!app.shows(closed, 8)) {
    assert(app.shows('^Start on this Mac$', 45), 'Expected the first page');
    assert(app.hands('press', '^Start on this Mac$'));
  }
  assert(app.shows(closed, 45), 'Expected signature refusal');
  await app.quit();
  await assertStopped('The app or its engine is still running');
  for (const path of ['This Mac', 'Lumen/data']) {
    const dir = join(TARGET.data, path);
    if (existsSync(dir))
      assert.deepEqual(readdirSync(dir, { recursive: true }), []);
  }
  console.log('Verified unsigned refusal and no planner or Lumen data', launch);
}
rmSync(TARGET.app, { recursive: true });
assert(!existsSync(TARGET.app));
console.log(
  'Removed the diagnostic app. Sign-in and persistence remain untested.'
);
