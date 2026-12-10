import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readRegularFileSync } from '../safe-fs.js';

const SEAL = 'tuturuuu-build-output-seal.json';

function layout(appRoot) {
  let path = resolve(appRoot);
  assert.ok(
    lstatSync(path).isDirectory(),
    'Expected an unlinked Build Output workspace'
  );
  for (const part of ['.cloudflare', 'output', 'v1']) {
    path = join(path, part);
    assert.ok(
      lstatSync(path).isDirectory(),
      'Expected an unlinked Build Output directory'
    );
  }
  return { version: path, output: resolve(path, '..') };
}

export function buildOutputTreeDigest(appRoot) {
  const { version, output } = layout(appRoot);
  assert.ok(
    readdirSync(output).every((name) => name === 'v1' || name === SEAL),
    'Unexpected directory or file outside Build Output v1'
  );
  const tree = createHash('sha256');
  function visit(dir, prefix) {
    for (const name of readdirSync(dir).sort()) {
      assert.ok(
        !/[\\\u0000-\u001f\u007f]/u.test(name),
        'Invalid Build Output path'
      );
      const path = join(dir, name);
      const item = lstatSync(path);
      const key = prefix + name;
      if (item.isDirectory()) {
        tree.update(JSON.stringify([key, 'directory']) + '\n');
        visit(path, key + '/');
      } else {
        assert.ok(
          item.isFile() && item.nlink === 1,
          'Expected an unlinked Build Output file'
        );
        const hash = createHash('sha256')
          .update(readRegularFileSync(path))
          .digest('hex');
        tree.update(JSON.stringify([key, 'file', hash]) + '\n');
      }
    }
  }
  visit(version, '');
  return tree.digest('hex');
}

export function sealBuildOutput(appRoot, source) {
  assert.match(source ?? '', /^[a-f0-9]{40}$/u, 'Expected a source commit');
  const { output } = layout(appRoot);
  const receipt = { source, sha256: buildOutputTreeDigest(appRoot) };
  writeFileSync(join(output, SEAL), JSON.stringify(receipt) + '\n', {
    flag: 'wx',
  });
  return receipt.sha256;
}

export function verifyBuildOutputSeal(appRoot, source) {
  assert.match(source ?? '', /^[a-f0-9]{40}$/u, 'Expected a source commit');
  const { output } = layout(appRoot);
  const receipt = JSON.parse(
    readRegularFileSync(join(output, SEAL), { encoding: 'utf8' })
  );
  assert.ok(
    receipt.source === source,
    'Build Output source differs from the admitted commit'
  );
  assert.ok(
    receipt.sha256 === buildOutputTreeDigest(appRoot),
    'Build Output tree differs from the admitted seal'
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , operation, appRoot, source = process.env.GITHUB_SHA] =
    process.argv;
  if (operation === 'seal') console.log(sealBuildOutput(appRoot, source));
  else if (operation === 'verify') verifyBuildOutputSeal(appRoot, source);
  else throw new Error('Expected seal or verify');
}
