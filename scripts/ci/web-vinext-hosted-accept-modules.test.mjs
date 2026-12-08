import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LEFTOVER_CHECKS,
  moduleDifference,
  namedLeftoverChecks,
  sealedModules,
  sealedVersionModules,
  versionModuleDigests,
} from './web-vinext-hosted-accept.mjs';
import {
  expectedModules,
  HEADERS_BYTES,
  moduleRead,
  NAMED,
  named,
  proof,
  REFUSED,
  serving,
  WINDOW,
  workerVersions,
} from './web-vinext-hosted-accept.fixture.mjs';
import {
  FAMILY,
  MODULE_BYTES,
  providerFixture,
} from './web-vinext-hosted-provider.fixture.mjs';
import { sha256 } from './web-vinext-sealed-artifact.mjs';

const base64 = (text) => Buffer.from(text).toString('base64');
// Changes exactly one byte: the low bit of the second-to-last character.
const flip = (text) =>
  text.slice(0, -2) +
  String.fromCharCode(text.charCodeAt(text.length - 2) ^ 1) +
  text.at(-1);

test('the expected version modules add each sealed Static Assets config file', (t) => {
  const { target } = providerFixture(t);
  assert.deepEqual(sealedModules(target), {
    'index.mjs': sha256(MODULE_BYTES),
  });
  assert.deepEqual(sealedVersionModules(target), expectedModules);
  const redirects = structuredClone(target);
  redirects.seal.files['output/v1/workers/default/assets/_redirects'] = {
    sha256: sha256('/a /b 301\n'),
  };
  assert.equal(
    sealedVersionModules(redirects)._redirects,
    sha256('/a /b 301\n')
  );
  const unrelated = structuredClone(target);
  unrelated.seal.files['output/v1/workers/default/assets/notes.txt'] = {
    sha256: sha256('x'),
  };
  assert.deepEqual(sealedVersionModules(unrelated), expectedModules);
  const noAssets = structuredClone(target);
  delete noAssets.seal.assetsDir;
  assert.deepEqual(sealedVersionModules(noAssets), sealedModules(target));
});

test('a code-only expectation refuses the documented Workers API module listing', () => {
  // The C-6 shape: every other check holds, and the listing adds `_headers`.
  const checks = namedLeftoverChecks(
    proof((value) => {
      value.expectedModules = { 'index.mjs': sha256(MODULE_BYTES) };
      value.liveModules = versionModuleDigests(moduleRead(), NAMED);
    })
  );
  assert.deepEqual(
    LEFTOVER_CHECKS.filter((name) => checks[name] !== true),
    ['moduleBytes']
  );
  assert.deepEqual(
    moduleDifference(
      { 'index.mjs': sha256(MODULE_BYTES) },
      versionModuleDigests(moduleRead(), NAMED)
    ),
    { expected: 1, live: 2, missing: 0, extra: 1, differing: 0 }
  );
});

test('snapshot accepts the documented listing only when every module is byte-identical', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const snapshot = (result) => {
    const fixture = providerFixture(t, {
      baseline: serving,
      projected: named(),
      workerVersions: workerVersions(result),
      providerOptions: {
        acceptLeftovers: { [FAMILY]: NAMED },
        acceptWindow: WINDOW,
      },
    });
    return fixture.provider.snapshot(fixture.target);
  };
  const accepted = await snapshot(moduleRead());
  assert.equal(accepted.acceptedLeftover.checks.moduleBytes, true);
  const refusals = {
    'one byte of _headers': [
      (result) =>
        (result.modules[1].content_base64 = base64(flip(HEADERS_BYTES))),
      { expected: 2, live: 2, missing: 0, extra: 0, differing: 1 },
    ],
    'one byte of index.mjs': [
      (result) =>
        (result.modules[0].content_base64 = base64(flip(MODULE_BYTES))),
      { expected: 2, live: 2, missing: 0, extra: 0, differing: 1 },
    ],
    'an unsealed _redirects': [
      (result) =>
        result.modules.push({
          name: '_redirects',
          content_type: 'text/plain',
          content_base64: base64('/a /b 301\n'),
        }),
      { expected: 2, live: 3, missing: 0, extra: 1, differing: 0 },
    ],
    'an unsealed text module': [
      (result) =>
        result.modules.push({
          name: 'notes.txt',
          content_type: 'text/plain',
          content_base64: base64('x'),
        }),
      { expected: 2, live: 3, missing: 0, extra: 1, differing: 0 },
    ],
    'a missing _headers': [
      (result) => result.modules.pop(),
      { expected: 2, live: 1, missing: 1, extra: 0, differing: 0 },
    ],
    'a _headers that is not text/plain': [
      (result) =>
        (result.modules[1].content_type = 'application/javascript+module'),
      null,
    ],
  };
  for (const [label, [edit, modules]] of Object.entries(refusals)) {
    const error = await snapshot(moduleRead(edit)).then(
      () => assert.fail(`${label} was accepted`),
      (reason) => reason
    );
    assert.match(error.message, REFUSED, label);
    assert.deepEqual(
      LEFTOVER_CHECKS.filter(
        (name) => error.leftoverAcceptance.checks[name] !== true
      ),
      ['moduleBytes'],
      label
    );
    assert.deepEqual(error.leftoverAcceptance.modules, modules, label);
  }
});
