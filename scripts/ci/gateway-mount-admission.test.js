// External and Playground mounts are admitted only by a full landed
// admission commit URL on the gateway config's usage-allowlist entry. The
// guard test covers the same rule through the allowlist transition.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  ADMISSION_SOURCE,
  COMMIT_ONLY_MOUNT_APPS,
  UNSAFE_GATEWAY_CONFIG,
  GATEWAY_MOUNT_ADMISSION_RULES,
  addedGatewayMounts,
  admissionCommitProblems,
  commitOnlyMountProblems,
  gatewayMountBindings,
  hasUnsafeConfigKey,
  gatewayMountDecisionApp,
  gitCommitPatch,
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

test('each dated mount rule admits only the apps it lists', () => {
  const [first, research, office, whiteboards] = [
    'IRIS-GATEWAY-MOUNT-ADMISSION-20261128',
    'IRIS-GATEWAY-MOUNT-ADMISSION-20261206',
    'IRIS-GATEWAY-MOUNT-ADMISSION-20261216',
    'IRIS-GATEWAY-MOUNT-ADMISSION-20261217',
  ];
  assert.deepEqual(Object.keys(GATEWAY_MOUNT_ADMISSION_RULES), [
    first,
    research,
    office,
    whiteboards,
  ]);
  assert.deepEqual(GATEWAY_MOUNT_ADMISSION_RULES[research], ['research']);
  assert.deepEqual(GATEWAY_MOUNT_ADMISSION_RULES[office], [
    'docs',
    'sheets',
    'slides',
    'wiki',
  ]);
  assert.deepEqual(GATEWAY_MOUNT_ADMISSION_RULES[whiteboards], ['whiteboards']);
  assert.equal(
    gatewayMountDecisionApp(`${whiteboards}/whiteboards`),
    'whiteboards'
  );
  assert.equal(gatewayMountDecisionApp(`${research}/research`), 'research');
  assert.equal(gatewayMountDecisionApp(`${first}/forms`), 'forms');
  assert.equal(gatewayMountDecisionApp(`${office}/docs`), 'docs');
  assert.equal(gatewayMountDecisionApp(`${office}/sheets`), 'sheets');
  assert.equal(gatewayMountDecisionApp(`${office}/slides`), 'slides');
  assert.equal(gatewayMountDecisionApp(`${office}/wiki`), 'wiki');
  for (const decision of [
    `${first}/research`,
    `${first}/whiteboards`,
    `${office}/whiteboards`,
    `${whiteboards}/forms`,
    `${whiteboards}/whiteboard`,
    `${research}/forms`,
    `${research}/external`,
    `${research}/research/*`,
    `${research}/Research`,
    `${research}/research `,
    'IRIS-GATEWAY-MOUNT-ADMISSION-20261207/research',
    undefined,
  ])
    assert.equal(gatewayMountDecisionApp(decision), null, String(decision));
});

const ruleLine = (rule, apps) =>
  `+  '${rule}': Object.freeze([${apps.map((app) => `'${app}'`).join(', ')}]),`;
// A whole-file patch whose rules object holds the given patch lines.
const rulesPatch = (...lines) =>
  [
    '@@ -1,2 +1,3 @@',
    ' const GATEWAY_MOUNT_ADMISSION_RULES = Object.freeze({',
    ...lines,
    ' });',
    '',
  ].join('\n');
const admissionProblems = (sha, patches, mountsAdded = ['research']) =>
  admissionCommitProblems(
    configPath,
    allowlist(`https://github.com/tutur3u/platform/commit/${sha}`),
    mountsAdded,
    (commit) => {
      if (!Object.hasOwn(patches, commit)) throw new Error('unknown commit');
      return patches[commit];
    }
  );

test('a commit decision admits an added mount only from the commit adding its dated rule', () => {
  const sha = 'a'.repeat(40);
  const rule = 'IRIS-GATEWAY-MOUNT-ADMISSION-20261206';
  assert.deepEqual(
    admissionProblems(sha, { [sha]: rulesPatch(ruleLine(rule, ['research'])) }),
    []
  );
  for (const patch of [
    '',
    rulesPatch(` ${ruleLine(rule, ['research']).slice(1)}`),
    rulesPatch(`-${ruleLine(rule, ['research']).slice(1)}`),
    rulesPatch(ruleLine(rule, ['forms'])),
    rulesPatch(ruleLine('IRIS-GATEWAY-MOUNT-ADMISSION-20261128', ['research'])),
    rulesPatch(ruleLine('IRIS-GATEWAY-MOUNT-ADMISSION-20990101', ['research'])),
    rulesPatch(`+// ${rule} research`),
  ])
    assert.match(
      admissionProblems(sha, { [sha]: patch }).join('\n'),
      /does not add a dated rule naming research/u,
      JSON.stringify(patch)
    );
  assert.match(
    admissionProblems(sha, {}).join('\n'),
    /cannot read admission commit a{40} for the \/research mount/u
  );
});

const patchProblems = (patch, apps) =>
  admissionProblems('a'.repeat(40), { ['a'.repeat(40)]: patch }, apps);

test('rule lists may span lines and hold comments', () => {
  const rule = "'IRIS-GATEWAY-MOUNT-ADMISSION-20261206'";
  const check = (lines) => patchProblems(rulesPatch(lines)).join('\n');
  for (const lines of [
    `+${rule}: freeze([\n+'docs', // first\n+'research',\n+]),`,
    ` ${rule}: freeze([\n 'docs',\n+'research',\n ]),`,
    `+/* } ]); */ ${rule}:\n+Object.freeze(['research'])`,
  ])
    assert.equal(check(lines), '', lines);
  for (const lines of [
    // Named in a comment only.
    `+${rule}: freeze([\n+// 'research',\n+'docs',\n+]),`,
    `+${rule}: freeze(['docs' /* 'research' */]),`,
    // Already admitted, and only split over lines here.
    `-${rule}: freeze(['research']),\n+${rule}: freeze([\n+'research',\n+]),`,
  ])
    assert.match(check(lines), /does not add a dated rule naming/u, lines);
});

test('rules in an unreadable form are refused', () => {
  const line = ruleLine('IRIS-GATEWAY-MOUNT-ADMISSION-20261206', ['research']);
  const patch = rulesPatch(line);
  for (const unreadable of [
    line,
    patch.replace("['research']", "[...OTHER, 'research']"),
    patch.replace("['research']", "['research'].concat(OTHER)"),
    patch.replace("'research'", '"research"'),
    patch.replace("'research'", "'re\\u0073earch', 'research'"),
    patch.replace("'research'", "'docs' 'research'"),
    patch.replace("['research']", "['research'"),
    patch.replace(' });', ' })'),
    patch.replace(' });', ' /* });'),
    patch.replace('Object.freeze({', '({'),
    rulesPatch(line, line),
    rulesPatch(' ...OTHER,', line),
    rulesPatch('-  ...OTHER,', line),
    `${patch}${patch.slice(patch.indexOf('\n') + 1)}`,
    `${patch}${patch}`,
  ])
    assert.match(
      patchProblems(unreadable).join('\n'),
      /cannot read the dated rules in commit a{40} for the \/research mount/u,
      unreadable
    );
});

test('the rules in this repository stay readable', () => {
  const file = require.resolve('./gateway-mount-admission.js');
  const source = fs.readFileSync(file, 'utf8');
  const patch = `@@ -0,0 +1,9 @@\n${source.replace(/^/gmu, '+')}`;
  const apps = ['research', 'docs', 'sheets', 'slides', 'wiki', 'whiteboards'];
  assert.deepEqual(patchProblems(patch, apps), []);
});

test('a landed commit that does not add the Research rule is rejected', () => {
  const unrelated = '97af26dd4e763220867d4501d651498f62e45dac';
  assert.deepEqual(admissionProblems(unrelated, { [unrelated]: '' }), [
    `${configPath}: commit ${unrelated} does not add a dated rule naming research`,
  ]);
});

test('commit-only mounts, refs and unchanged mounts skip the rule-commit check', () => {
  const sha = 'b'.repeat(40);
  assert.deepEqual(admissionProblems(sha, {}, ['external']), []);
  assert.deepEqual(admissionProblems(sha, {}, []), []);
  assert.deepEqual(
    admissionCommitProblems(
      configPath,
      allowlist('IRIS-GATEWAY-MOUNT-ADMISSION-20261206/research'),
      ['research'],
      () => {
        throw new Error('not read');
      }
    ),
    []
  );
});

test('the Research rule admits a clean Research mount and never a config with an unsafe key', () => {
  const sha = 'd'.repeat(40);
  const decision = `https://github.com/tutur3u/platform/commit/${sha}`;
  const patches = {
    [sha]: rulesPatch(
      ruleLine('IRIS-GATEWAY-MOUNT-ADMISSION-20261206', ['research'])
    ),
  };
  const clean = addedGatewayMounts(config('ai'), config('ai', 'research'));
  assert.deepEqual(clean, ['research']);
  assert.deepEqual(problems(decision, clean), []);
  assert.deepEqual(admissionProblems(sha, patches, clean), []);

  for (const current of [
    `{ "services": [ ${ai}, ${binding('research')} ], "vars": { "__proto__": {} } }`,
    `{ "services": [ ${ai} ], "__proto__": { "services": [ ${binding('research')} ] } }`,
  ]) {
    const added = addedGatewayMounts(config('ai'), current);
    assert.ok(added.includes(UNSAFE_GATEWAY_CONFIG), current);
    assert.deepEqual(problems(decision, added), [unsafeProblem], current);
    assert.deepEqual(admissionProblems(sha, patches, added), [], current);
  }
});

test('the Research rule never admits a gateway config with an unsafe key', () => {
  // The same two checks the allowlist transition concatenates for the gateway.
  const rule = 'IRIS-GATEWAY-MOUNT-ADMISSION-20261206';
  const sha = 'e'.repeat(40);
  const readCommitPatch = (commit) => {
    if (commit !== sha) throw new Error(`unknown commit ${commit}`);
    return rulesPatch(ruleLine(rule, ['research']));
  };
  const research = binding('research');
  const base = '{ "services": [] }';
  const refused = unsafeProblem;
  for (const decision of [
    `${rule}/research`,
    `https://github.com/tutur3u/platform/commit/${sha}`,
  ]) {
    const check = (current) => {
      const added = addedGatewayMounts(base, current);
      return [
        ...commitOnlyMountProblems(configPath, allowlist(decision), added),
        ...admissionCommitProblems(
          configPath,
          allowlist(decision),
          added,
          readCommitPatch
        ),
      ];
    };
    assert.deepEqual(check(`{ "services": [ ${research} ] }`), [], decision);
    for (const current of [
      `{ "services": [ ${research} ], "vars": { "__proto__": {} } }`,
      `{ "services": [], "__proto__": { "services": [ ${research} ] } }`,
      `{ "services": [ ${research} ], "constructor": {} }`,
      `{ "services": [ ${research} ], "env": { "x": { "prototype": {} } } }`,
    ])
      assert.deepEqual(check(current), [refused], `${decision} ${current}`);
  }
});

function createAdmissionFixtureRepo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-mount-adm-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(path.join(repo, path.dirname(ADMISSION_SOURCE)), {
    recursive: true,
  });
  const git = (args, cwd = repo) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'test',
        GIT_AUTHOR_EMAIL: 'test@example.com',
        GIT_COMMITTER_NAME: 'test',
        GIT_COMMITTER_EMAIL: 'test@example.com',
      },
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  const commitRule = (content, message) => {
    fs.writeFileSync(path.join(repo, ADMISSION_SOURCE), content);
    git(['add', '--', ADMISSION_SOURCE]);
    git(['commit', '-m', message]);
    return git(['rev-parse', 'HEAD']);
  };
  git(['init', '-b', 'main']);
  const baseBody =
    "const GATEWAY_MOUNT_ADMISSION_RULES = Object.freeze({\n  'IRIS-GATEWAY-MOUNT-ADMISSION-20261128': GATEWAY_MOUNT_APPS,\n});\n";
  const withResearchRule =
    "const GATEWAY_MOUNT_ADMISSION_RULES = Object.freeze({\n  'IRIS-GATEWAY-MOUNT-ADMISSION-20261128': GATEWAY_MOUNT_APPS,\n  'IRIS-GATEWAY-MOUNT-ADMISSION-20261206': Object.freeze(['research']),\n});\n";

  const initial = commitRule(baseBody, 'chore: initial rules');
  const landedRule = commitRule(withResearchRule, 'chore: admit research rule');
  const mainTip = commitRule(
    `${withResearchRule}// landed follow-up\n`,
    'chore: main tip'
  );

  // Unmerged side-branch commit reachable in git objects but not in mainTip.
  git(['checkout', '-q', '-b', 'side-unmerged', initial]);
  const sideRule = commitRule(withResearchRule, 'chore: unmerged side rule');

  // Change-only commit on top of mainTip (ancestor of HEAD, NOT mainTip).
  git(['checkout', '-q', '-b', 'pr-change', mainTip]);
  const prOnlyRule = commitRule(
    `${baseBody}  'IRIS-GATEWAY-MOUNT-ADMISSION-20261206': Object.freeze(['research']), // pr-only\n`,
    'chore: change-only rule'
  );

  // Shallow clones of the repo (depth 1 omits mainTip; depth 2 is still shallow).
  const shallow1 = path.join(dir, 'shallow-1');
  const shallow2 = path.join(dir, 'shallow-2');
  git(['clone', '--depth=1', `file://${repo}`, shallow1], dir);
  git(['clone', '--depth=2', `file://${repo}`, shallow2], dir);

  return {
    repo,
    commitRule,
    initial,
    landedRule,
    mainTip,
    sideRule,
    prOnlyRule,
    shallow1,
    shallow2,
  };
}

test('gitCommitPatch shows the whole file, so a long rule list stays readable', (t) => {
  const { repo, commitRule } = createAdmissionFixtureRepo(t);
  const body = (...apps) =>
    `const GATEWAY_MOUNT_ADMISSION_RULES = Object.freeze({
  'IRIS-GATEWAY-MOUNT-ADMISSION-20261206': Object.freeze([
${apps.map((app) => `    '${app}',`).join('\n')}
  ]),
});
`;
  const others = [...'abcdefgh'];
  commitRule(body(...others), 'chore: long rule');
  const added = commitRule(body(...others, 'research'), 'chore: add research');
  const reordered = commitRule(body('research', ...others), 'chore: reorder');
  const check = (sha) =>
    admissionCommitProblems(
      configPath,
      allowlist(`https://github.com/tutur3u/platform/commit/${sha}`),
      ['research'],
      gitCommitPatch(repo, reordered)
    );
  assert.deepEqual(check(added), []);
  assert.match(check(reordered).join('\n'), /does not add a dated rule/u);
});

test('gitCommitPatch reads a landed ancestor commit and refuses non-ancestors, change-only commits, missing base and shallow clones', (t) => {
  const {
    repo,
    landedRule,
    mainTip,
    sideRule,
    prOnlyRule,
    shallow1,
    shallow2,
  } = createAdmissionFixtureRepo(t);
  const url = (sha) => `https://github.com/tutur3u/platform/commit/${sha}`;

  // Landed ancestor of the base returns the real patch and passes.
  const patch = gitCommitPatch(repo, mainTip)(landedRule);
  assert.match(patch, /IRIS-GATEWAY-MOUNT-ADMISSION-20261206/u);
  assert.deepEqual(
    admissionCommitProblems(
      configPath,
      allowlist(url(landedRule)),
      ['research'],
      gitCommitPatch(repo, mainTip)
    ),
    []
  );

  // Unmerged non-ancestor commit is refused.
  assert.throws(() => gitCommitPatch(repo, mainTip)(sideRule));
  assert.match(
    admissionCommitProblems(
      configPath,
      allowlist(url(sideRule)),
      ['research'],
      gitCommitPatch(repo, mainTip)
    ).join('\n'),
    /cannot read admission commit/u
  );

  // Commit existing only in the change itself (ancestor of HEAD, not base) is refused.
  assert.throws(() => gitCommitPatch(repo, mainTip)(prOnlyRule));
  assert.match(
    admissionCommitProblems(
      configPath,
      allowlist(url(prOnlyRule)),
      ['research'],
      gitCommitPatch(repo, mainTip)
    ).join('\n'),
    /cannot read admission commit/u
  );

  // Missing, blank, flag-like, or unknown base and invalid commit SHAs fail closed.
  for (const badBase of [undefined, '', '   ', '-x', '--all'])
    assert.throws(
      () => gitCommitPatch(repo, badBase)(landedRule),
      /missing base revision/u
    );
  for (const badSha of [`-${'a'.repeat(39)}`, 'HEAD', 'a'.repeat(39)])
    assert.throws(
      () => gitCommitPatch(repo, mainTip)(badSha),
      /invalid admission commit/u
    );
  for (const badBase of [undefined, '', '   ', '--all', 'f'.repeat(40)]) {
    assert.throws(() => gitCommitPatch(repo, badBase)(landedRule));
    assert.match(
      admissionCommitProblems(
        configPath,
        allowlist(url(landedRule)),
        ['research'],
        gitCommitPatch(repo, badBase)
      ).join('\n'),
      /cannot read admission commit/u
    );
  }

  // Shallow checkouts fail closed even when the base commit is present.
  for (const shallow of [shallow1, shallow2]) {
    assert.throws(
      () => gitCommitPatch(shallow, mainTip)(landedRule),
      /shallow/u
    );
    assert.match(
      admissionCommitProblems(
        configPath,
        allowlist(url(landedRule)),
        ['research'],
        gitCommitPatch(shallow, mainTip)
      ).join('\n'),
      /cannot read admission commit/u
    );
  }
});
