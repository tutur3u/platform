// External and Playground mounts are admitted only by a full landed
// admission commit URL on the gateway config's usage-allowlist entry. The
// guard test covers the same rule through the allowlist transition.
const assert = require('node:assert/strict');
const test = require('node:test');
const {
  COMMIT_ONLY_MOUNT_APPS,
  UNSAFE_GATEWAY_CONFIG,
  addedGatewayMounts,
  commitOnlyMountProblems,
  gatewayMountBindings,
  hasUnsafeConfigKey,
} = require('./gateway-mount-admission.js');
const parityCases = require('./fixtures/gateway-mount-parity/cases.js');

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

const unsafeProblem = `${configPath}: __proto__, constructor and prototype keys and unparsed configs are refused; the deploy CLI reads bindings through them`;
const external = binding('external');
const ai = binding('ai');

const refusedWithEitherDecision = (current) => {
  assert.equal(hasUnsafeConfigKey(current), true, current);
  const added = addedGatewayMounts(config('ai'), current);
  assert.ok(added.includes(UNSAFE_GATEWAY_CONFIG), current);
  for (const decision of [
    commitUrl,
    'https://github.com/tutur3u/platform/pull/6485',
  ])
    assert.ok(problems(decision, added).includes(unsafeProblem), current);
};

test('a top-level __proto__ services list fails closed', () => {
  refusedWithEitherDecision(
    `{ "__proto__": { "services": [ ${ai}, ${external} ] } }`
  );
});

test('a per-environment __proto__ services list fails closed', () => {
  refusedWithEitherDecision(
    `{ "services": [ ${ai} ], "env": { "production": { "__proto__": { "services": [ ${ai}, ${external} ] } } } }`
  );
  refusedWithEitherDecision(
    `{ "env": { "__proto__": { "services": [ ${external} ] } } }`
  );
});

test('a __proto__ key fails closed at any depth and in any spelling', () => {
  for (const current of [
    `{ "services": [ ${ai}, { "__proto__": { "binding": "MOUNT_EXTERNAL" }, "service": "tuturuuu-external" } ] }`,
    `{ "__pro\\u0074o__": { "services": [ ${external} ] } }`,
    `{ // c\n "__proto__": /* c */ { "services": [ ${external}, ], }, }`,
    `{ "__proto__": { "services": [ ${external} `,
  ])
    refusedWithEitherDecision(current);
});

test('constructor and prototype keys fail closed at any depth', () => {
  for (const key of ['constructor', 'prototype'])
    for (const current of [
      `{ "${key}": {}, "services": [ ${ai} ] }`,
      `{ "services": [ ${ai} ], "vars": { "a": { "${key}": 1 } } }`,
    ]) {
      assert.equal(hasUnsafeConfigKey(current), true, current);
      assert.deepEqual(
        problems(commitUrl, addedGatewayMounts(config('ai'), current)),
        [unsafeProblem],
        current
      );
    }
});

test('a leading BOM is stripped once, as the deploy reader does', () => {
  const bom = '\uFEFF';
  // The escaped value and the escaped key both bind External in the deploy
  // reader; the guard decodes them after the BOM is gone.
  for (const current of [
    `${bom}{ "services": [ ${ai}, { "binding": "MOUNT_\\u0045XTERNAL", "service": "tuturuuu-external" } ] }`,
    `${bom}{ "services": [ ${ai}, { "bind\\u0069ng": "MOUNT_EXTERNAL", "service": "tuturuuu-external" } ] }`,
    `${bom}${config('ai', 'external')}`,
  ]) {
    assert.equal(hasUnsafeConfigKey(current), false, current);
    assert.deepEqual(addedGatewayMounts(config('ai'), current), ['external']);
    assert.deepEqual(
      problems('https://github.com/tutur3u/platform/pull/6485', ['external']),
      [
        `${configPath}: the /external mount needs its landed admission commit URL`,
      ]
    );
  }
  assert.deepEqual(
    addedGatewayMounts(
      `${bom}${config('ai')}`,
      `${bom}{ "services": [ ${ai}, { "binding": "MOUNT_\\u0045XTERNAL" } ] }`
    ),
    ['external']
  );
});

test('a BOM plus a prototype-changing key, or a second BOM, is refused', () => {
  refusedWithEitherDecision(
    `\uFEFF{ "__proto__": { "services": [ ${ai}, ${external} ] } }`
  );
  refusedWithEitherDecision(`\uFEFF\uFEFF${config('ai', 'external')}`);
});

test('any config that does not parse is refused, whatever it binds', () => {
  for (const current of [
    '{ "services": [ { "binding": "MOUNT_AI" } ',
    `{ "services": [ ${ai} ] }}`,
    `{ "services": [ ${ai} ] /* open`,
    `{ "services": [ ${ai} ] },\u00a0`,
    `{ services: [ ${ai} ] }`,
    "{ 'services': [] }",
    '{"binding":"MOUNT_\\uZZZZ"}',
  ])
    refusedWithEitherDecision(current);
  // An empty base is not a config to refuse; only the current side is.
  assert.deepEqual(addedGatewayMounts('', config('ai')), ['ai']);
  assert.equal(hasUnsafeConfigKey(''), false);
});

test('the reading stays reportable when a config is refused', () => {
  assert.deepEqual(
    [...gatewayMountBindings(`{ "services": [ ${ai}, ${external} ] }}`)].sort(),
    ['ai', 'external']
  );
});

test('ordinary configs, prose and string values carry no unsafe key', () => {
  for (const current of [
    config('ai', 'external'),
    `{ "vars": { "NOTE": "__proto__ constructor prototype" }, "services": [ ${ai} ] }`,
    `{ // "__proto__": {}\n "services": [ ${ai} ] }`,
    `{ "__proto": 1, "proto__": 2, "constructors": 3, "services": [ ${ai} ] }`,
  ]) {
    assert.equal(hasUnsafeConfigKey(current), false, current);
    assert.ok(
      !addedGatewayMounts(config('ai'), current).includes(UNSAFE_GATEWAY_CONFIG)
    );
  }
});

// Pinned reader results: the guard finds exactly the bindings the deploy CLI
// binds, or refuses the config outright.
for (const { name, source, bound, unsafe } of parityCases)
  test(`guard agrees with the deploy reader or refuses: ${name}`, () => {
    const added = addedGatewayMounts('', source);
    assert.equal(added.includes(UNSAFE_GATEWAY_CONFIG), unsafe === true);
    if (unsafe || bound === null) return;
    assert.deepEqual([...gatewayMountBindings(source)].sort(), bound);
    assert.deepEqual([...added].sort(), bound);
  });
