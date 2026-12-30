// Only tests of the historical app need its files. The release always tests
// the named source, even if the checkout that supplies the tools has moved.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { assertSource, BASE_TREE } from './source-pin.mjs';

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
    }).trim() === BASE_TREE
  );
}

const available = hasFixture();
export const appTest = (name, body) =>
  test(
    name,
    { skip: available ? false : 'Requires the Stable 1.1.0 app tree' },
    body
  );
