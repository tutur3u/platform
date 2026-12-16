// Gateway service bindings outside MOUNT_<APP> reach a Worker without the
// mount path list, so adding one needs a landed admission commit that is an
// ancestor of the pre-change base, whatever else the change admits. Uses
// SCANNER from cli-usage-ratchet.js so this file stays outside the CLI token
// ratchet while testing validateAllowlistTransition directly.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { SCANNER } = require('../check-changed/cli-usage-ratchet.js');
const {
  addedGatewayServiceBindings,
  gatewayAdmissionProblems,
  gatewayConfigAdditions,
  serviceBindingAdmissionProblems,
} = require('./gateway-mount-admission.js');
const { GATEWAY_MOUNT_CONFIG, validateAllowlistTransition } = require(
  path.join(__dirname, '..', '..', SCANNER)
);

const configPath = 'apps/gateway/gateway-config.jsonc';
const sha = 'a'.repeat(40);
const commitUrl = `https://github.com/tutur3u/platform/commit/${sha}`;
const allowlist = (decision, path = configPath) => ({
  files: { [path]: { admitted: { decision, reason: 'reviewed' } } },
});
const config = (...bindings) =>
  `{\n  "services": [\n${bindings
    .map(
      (name) =>
        `    { "binding": "${name}", "service": "tuturuuu-${name.split('_').at(-1).toLowerCase()}" },`
    )
    .join('\n')}\n  ],\n}\n`;
const landed = (candidate) => {
  if (candidate !== sha) throw new Error('not an ancestor');
  return '';
};

test('added non-mount bindings are read from the parsed service lists', () => {
  const base = config('MOUNT_WIKI', 'APP_DOCS');
  assert.deepEqual(addedGatewayServiceBindings(base, base), []);
  assert.deepEqual(
    addedGatewayServiceBindings(
      base,
      config('MOUNT_WIKI', 'APP_DOCS', 'BUILD_INFO_WORLDS')
    ),
    ['BUILD_INFO_WORLDS']
  );
  assert.deepEqual(
    addedGatewayServiceBindings(base, config('MOUNT_WIKI', 'MOUNT_WORLDS')),
    []
  );
  assert.deepEqual(
    addedGatewayServiceBindings(
      `// { "binding": "BUILD_INFO_WORLDS" }\n${base}`,
      config('BUILD_INFO_WORLDS')
    ),
    ['BUILD_INFO_WORLDS']
  );
  const perEnv = `{ "env": { "staging": { "services": [{ "binding": "PROBE", "service": "tuturuuu-x" }] } } }`;
  assert.deepEqual(addedGatewayServiceBindings('{}', perEnv), ['PROBE']);
  assert.deepEqual(
    addedGatewayServiceBindings('{}', `${config('BUILD_INFO_WORLDS')} broken`),
    ['BUILD_INFO_WORLDS']
  );
  assert.deepEqual(
    gatewayConfigAdditions(
      base,
      config('MOUNT_WIKI', 'MOUNT_AI', 'BUILD_INFO_WORLDS')
    ),
    { mountsAdded: ['ai'], bindingsAdded: ['BUILD_INFO_WORLDS'] }
  );
});

test('an added non-mount binding needs a landed ancestor commit URL', () => {
  const check = (decision, bindingsAdded = ['BUILD_INFO_WORLDS']) =>
    serviceBindingAdmissionProblems(
      configPath,
      allowlist(decision),
      bindingsAdded,
      landed
    );
  assert.deepEqual(check(commitUrl), []);
  assert.deepEqual(check(undefined, []), []);
  for (const decision of [
    'https://github.com/tutur3u/platform/pull/6485',
    'IRIS-GATEWAY-MOUNT-ADMISSION-20261128/worlds',
    `${commitUrl}/`,
    `https://github.com/tutur3u/platform/commit/${'a'.repeat(7)}`,
    undefined,
  ])
    assert.match(
      check(decision).join('\n'),
      /BUILD_INFO_WORLDS needs a landed admission commit URL/u,
      String(decision)
    );
  assert.match(
    check(`https://github.com/tutur3u/platform/commit/${'b'.repeat(40)}`).join(
      '\n'
    ),
    /cites b{40}, which is not a landed commit on the base/u
  );
});

test('the allowlist transition refuses a non-mount binding without a landed commit', () => {
  const current = (decision) => allowlist(decision, GATEWAY_MOUNT_CONFIG);
  const transition = (decision) =>
    validateAllowlistTransition(undefined, current(decision), {
      mountsAdded: [],
      bindingsAdded: ['BUILD_INFO_WORLDS'],
      readCommitPatch: landed,
    }).filter((problem) => problem.includes('BUILD_INFO_WORLDS'));
  assert.deepEqual(transition(commitUrl), []);
  assert.equal(
    transition('https://github.com/tutur3u/platform/pull/6485').length,
    1
  );
  assert.equal(
    transition(`https://github.com/tutur3u/platform/commit/${'b'.repeat(40)}`)
      .length,
    1
  );
  assert.deepEqual(
    gatewayAdmissionProblems(configPath, allowlist(commitUrl), {
      mountsAdded: [],
      bindingsAdded: ['BUILD_INFO_WORLDS'],
      readCommitPatch: () => {
        throw new Error('unreadable');
      },
    }).length,
    1
  );
});
