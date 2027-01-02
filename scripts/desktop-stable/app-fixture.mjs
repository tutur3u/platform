// The tests of the app need the app of this release. The release always tests
// the named source, even if the checkout that supplies the tools has moved on.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { APP_TREE, assertSource, SOURCE } from './release-source.mjs';

const root = join(import.meta.dirname, '../..');
const release = process.env.RELEASE_CHANNEL === 'stable';
export const appRoot = release
  ? join(process.env.GITHUB_WORKSPACE, 'source')
  : root;

function hasFixture() {
  if (release) {
    assertSource(appRoot, process.env.RELEASE_SOURCE_SHA);
    return true;
  }
  // A source archive has no history. Run the comparisons in that case too.
  if (!existsSync(join(root, '.git'))) return true;
  return (
    execFileSync('git', ['rev-parse', 'HEAD:apps/desktop/app'], {
      cwd: root,
      encoding: 'utf8',
    }).trim() === APP_TREE
  );
}

const available = hasFixture();
export const appTest = (name, body) =>
  test(
    name,
    { skip: available ? false : 'Requires the app tree of this release' },
    body
  );
/** For what compares the named commit, which a new release does not have yet. */
export const sourceTest = (name, body) =>
  test(name, { skip: SOURCE ? false : 'No commit is named yet' }, body);
