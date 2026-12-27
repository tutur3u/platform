// Read-only checks on pre-signed synthetic applications. No fixture is opened.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { helper, parent, verify } from './release.mjs';

assert.equal(process.argv.length, 3, 'Expected the signed fixture directory');
const fixtures = realpathSync(process.argv[2]);
for (const [name, id] of [
  ['parent', parent],
  ['helper', helper],
]) {
  const paths = new Set();
  for (const kind of [
    'valid',
    'wrong-id',
    'wrong-team',
    'development',
    'broken',
  ]) {
    const path = join(fixtures, name, kind + '.app');
    assert.ok(lstatSync(path).isDirectory());
    assert.ok(!paths.has(realpathSync(path)));
    paths.add(realpathSync(path));
    const shown = spawnSync('/usr/bin/codesign', ['-d', '--verbose=4', path], {
      encoding: 'utf8',
    });
    assert.equal(shown.status, 0);
    const lines = shown.stderr.split('\n');
    const identifier = lines.find((line) => line.startsWith('Identifier='));
    const team = lines.find((line) => line.startsWith('TeamIdentifier='));
    assert.ok(identifier && team);
    assert.equal(identifier === 'Identifier=' + id, kind !== 'wrong-id');
    assert.equal(team === 'TeamIdentifier=8H6TTBD6T8', kind !== 'wrong-team');
    assert.match(
      shown.stderr,
      kind === 'development'
        ? /^Authority=Apple Development: /mu
        : /^Authority=Developer ID Application: /mu
    );
    const basic = () =>
      execFileSync(
        '/usr/bin/codesign',
        ['--verify', '--deep', '--strict', path],
        { stdio: 'pipe' }
      );
    if (kind === 'broken') assert.throws(basic);
    else basic();
    if (kind === 'valid') verify(path, id);
    else
      assert.throws(
        () => verify(path, id),
        (error) => error.status > 0
      );
  }
}
