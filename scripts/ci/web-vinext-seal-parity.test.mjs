import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fixtureApp, SHA } from './web-vinext-seal.fixture.mjs';
import { sealFamily } from './web-vinext-seal.mjs';
import { compareSealedRoots } from './web-vinext-seal-parity.mjs';
import { BUNDLE_DIR } from './web-vinext-sealed-artifact.mjs';

function sealed(t, overrides) {
  const { app, out, family } = fixtureApp(t, overrides);
  sealFamily({ appDir: app, family, sha: SHA, outDir: out });
  return { root: dirname(out), out };
}

test('compares sealed publishing bytes independent of build paths', (t) => {
  const manual = sealed(t);
  const ci = sealed(t);
  const result = compareSealedRoots(manual.root, ci.root, SHA, ['api-core']);
  assert.equal(result.matches, true);
  assert.notEqual(result.families[0].manualSeal, result.families[0].ciSeal);
  assert.deepEqual(result.families[0].differences, []);
});

test('flags byte drift and rejects a tampered seal or a missing family', (t) => {
  const manual = sealed(t);
  const ci = sealed(t, { chunk: 'const page = "changed";\n' });
  const compare = () =>
    compareSealedRoots(manual.root, ci.root, SHA, ['api-core']);
  const result = compare();
  assert.equal(result.matches, false);
  assert.deepEqual(result.families[0].differences, [
    { path: `${BUNDLE_DIR}/ssr/index.js`, kind: 'changed' },
  ]);
  assert.throws(
    () => compareSealedRoots(manual.root, ci.root, SHA, ['web-rest']),
    /manual sealed family set/
  );
  writeFileSync(join(ci.out, BUNDLE_DIR, 'ssr/index.js'), 'tampered');
  assert.throws(compare, /sealed file|hash mismatch|size mismatch/);
});
