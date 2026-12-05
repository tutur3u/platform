// External and Playground mounts are admitted only by a full landed
// admission commit URL on the gateway config's usage-allowlist entry. The
// guard test covers the same rule through the allowlist transition.
const assert = require('node:assert/strict');
const test = require('node:test');
const {
  COMMIT_ONLY_MOUNT_APPS,
  addedGatewayMounts,
  commitOnlyMountProblems,
  gatewayMountBindings,
} = require('./gateway-mount-admission.js');

const configPath = 'apps/gateway/gateway-config.jsonc';
const commitUrl = `https://github.com/tutur3u/platform/commit/${'c'.repeat(40)}`;
const allowlist = (decision) => ({
  files: { [configPath]: { admitted: { decision, reason: 'reviewed' } } },
});
const problems = (decision, mountsAdded) =>
  commitOnlyMountProblems(configPath, allowlist(decision), mountsAdded);

const binding = (app) =>
  `{ "binding": "MOUNT_${app.toUpperCase()}", "service": "tuturuuu-${app}" }`;
const config = (...apps) =>
  `{\n  "services": [\n    ${apps.map(binding).join(',\n    ')},\n  ],\n}\n`;

test('commit-only mounts are External and Playground', () => {
  assert.deepEqual(COMMIT_ONLY_MOUNT_APPS, ['external', 'playground']);
});

for (const app of ['external', 'playground']) {
  test(`${app} mount accepts only a full landed admission commit URL`, () => {
    assert.deepEqual(problems(commitUrl, [app]), []);
    for (const decision of [
      `IRIS-GATEWAY-MOUNT-ADMISSION-20261128/${app}`,
      `https://github.com/tutur3u/platform/commit/${app.toUpperCase()}_ADMISSION_SHA`,
      `https://github.com/tutur3u/platform/commit/${'c'.repeat(7)}`,
      `https://github.com/tutur3u/platform/commit/${'c'.repeat(39)}`,
      `https://github.com/tutur3u/platform/commit/${'C'.repeat(40)}`,
      `${commitUrl}/`,
      `${commitUrl}#diff`,
      ` ${commitUrl}`,
      'https://github.com/tutur3u/platform/pull/6485',
      `https://github.com/tutur3u/platform/tree/${'c'.repeat(40)}`,
      `https://github.com/other/platform/commit/${'c'.repeat(40)}`,
      undefined,
    ])
      assert.deepEqual(
        problems(decision, [app]),
        [
          `${configPath}: the /${app} mount needs its landed admission commit URL`,
        ],
        String(decision)
      );
    assert.deepEqual(
      commitOnlyMountProblems(configPath, { files: {} }, [app]).length,
      1
    );
  });
}

test('other mounts and unchanged mounts are outside the commit-only rule', () => {
  const pull = 'https://github.com/tutur3u/platform/pull/6485';
  assert.deepEqual(problems(pull, []), []);
  assert.deepEqual(problems(pull, ['ai', 'drive']), []);
  assert.deepEqual(problems(pull), []);
});

test('mount detection compares gateway bindings, not prose', () => {
  assert.deepEqual(addedGatewayMounts(config('ai'), config('ai')), []);
  assert.deepEqual(addedGatewayMounts(config('ai'), config('ai', 'external')), [
    'external',
  ]);
  assert.deepEqual(
    addedGatewayMounts(config('ai', 'playground'), config('ai')),
    []
  );
  assert.deepEqual(addedGatewayMounts('', config('ai', 'playground')), [
    'ai',
    'playground',
  ]);
  assert.deepEqual(
    addedGatewayMounts(
      `// MOUNT_EXTERNAL later\n${config('ai')}`,
      config('ai')
    ),
    []
  );
});

test('a commented-out binding in the base never hides a real one', () => {
  const real = config('ai', 'external');
  for (const base of [
    `// { "binding": "MOUNT_EXTERNAL", "service": "tuturuuu-external" },\n${config('ai')}`,
    `/* { "binding": "MOUNT_EXTERNAL" } */\n${config('ai')}`,
    config('ai').replace(
      '"services": [',
      '"services": [\n    // { "binding": "MOUNT_EXTERNAL", "service": "tuturuuu-external" },'
    ),
    `{ "note": "\\"binding\\": \\"MOUNT_EXTERNAL\\"", ${config('ai').slice(1)}`,
  ])
    assert.deepEqual(addedGatewayMounts(base, real), ['external'], base);
});

test('bindings are read from the parsed service lists only', () => {
  assert.deepEqual(
    [
      ...gatewayMountBindings(`{
      // "services": [{ "binding": "MOUNT_PLAYGROUND" }],
      "services": [{ "binding": "MOUNT_AI", "service": "tuturuuu-ai" },],
      "vars": { "MOUNT_NOTE": "{ \\"binding\\": \\"MOUNT_CHAT\\" }" },
      "env": { "staging": { "services": [{ "binding": "MOUNT_DRIVE" }] } },
      /* "binding": "MOUNT_EXTERNAL" */
    }`),
    ],
    ['ai', 'drive']
  );
  assert.deepEqual(
    [...gatewayMountBindings('{ "services": [ { "binding": "MOUNT_AI" } ')],
    ['ai']
  );
  assert.deepEqual(
    [...gatewayMountBindings('{ /* "binding": "MOUNT_AI" */ "services": [ ')],
    []
  );
});
