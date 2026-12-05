const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const {
  findDeadGuidancePaths,
  isGuidanceFile,
} = require('./check-agent-guidance-paths.js');

function scan(texts, extraFiles = []) {
  const files = [...Object.keys(texts), ...extraFiles];
  return findDeadGuidancePaths({
    files,
    readText: (file) => texts[file] ?? null,
    exists: (file) => files.includes(path.posix.normalize(file)),
  });
}

function missing(citation) {
  return { file: 'AGENTS.md', line: 1, cited: citation };
}

test('the repository guidance cites only existing paths', () => {
  assert.deepEqual(
    findDeadGuidancePaths({
      commit: process.env.TUTURUUU_CHECK_COMMITTED_TREE || undefined,
    }),
    []
  );
});

test('selects nested AGENTS and CLAUDE files and maintained skills', () => {
  for (const file of [
    'AGENTS.md',
    'CLAUDE.md',
    'apps/contacts/CLAUDE.md',
    'apps/web/src/AGENTS.md',
    'plugins/tuturuuu/skills/x/references/y.md',
  ]) {
    assert.equal(isGuidanceFile(file), true, file);
  }
  assert.equal(isGuidanceFile('.agents/skills/vendor/SKILL.md'), false);
});

test('discovers untracked guidance and reads unstaged edits and deletions', (t) => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guidance-paths-'));
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', rootDir, ...args]);
  const write = (file, data = '') => {
    const target = path.join(rootDir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
  };
  git('init', '-q');
  write('AGENTS.md', '[target](target.md)');
  write('target.md');
  write('apps/contacts/CLAUDE.md');
  git('add', 'AGENTS.md', 'target.md', 'apps/contacts/CLAUDE.md');
  assert.deepEqual(findDeadGuidancePaths({ rootDir }), []);
  fs.unlinkSync(path.join(rootDir, 'target.md'));
  write('apps/contacts/CLAUDE.md', '[edited](missing.md)');
  write('apps/contacts/src/AGENTS.md', '[new](missing.md)');
  assert.deepEqual(findDeadGuidancePaths({ rootDir }), [
    missing('target.md'),
    { file: 'apps/contacts/CLAUDE.md', line: 1, cited: 'missing.md' },
    { file: 'apps/contacts/src/AGENTS.md', line: 1, cited: 'missing.md' },
  ]);
});

test('skips an inaccessible guidance directory but errors for an unreadable file', (t) => {
  const rootDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'guidance-permissions-')
  );
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));
  const file = 'AGENTS.md';
  const target = path.join(rootDir, file);
  fs.mkdirSync(target);

  const open = fs.openSync;
  const denied = Object.assign(new Error('Cannot open guidance'), {
    code: 'EACCES',
  });
  t.mock.method(fs, 'openSync', (candidate, ...args) => {
    if (candidate === target) throw denied;
    return open(candidate, ...args);
  });

  const scanWorkingTree = () =>
    findDeadGuidancePaths({ rootDir, files: [file] });
  assert.deepEqual(scanWorkingTree(), []);

  fs.rmdirSync(target);
  fs.closeSync(open(target, 'wx'));
  assert.throws(scanWorkingTree, (error) => error === denied);
});

test('reports dead file-relative and repository paths, including directories', () => {
  const skill = 'plugins/tuturuuu/skills/demo/references/notes.md';
  const dead = scan(
    {
      [skill]: [
        'See [runbook](../../../../../apps/docs/missing.mdx#anchor).',
        'Run `scripts/ci/missing-guard.js` and [the root script](../../../../../scripts/ci/real.js).',
        'Open [real](../../../../../apps/docs/real.mdx).',
        'Open `./missing.md`, `../assets`, and `apps\\missing\\src`.',
        'Open `./real.md` and `../references`.',
      ].join('\n'),
    },
    [
      'apps/docs/real.mdx',
      'scripts/ci/real.js',
      skill.replace('notes.md', 'real.md'),
      path.posix.dirname(skill),
    ]
  );
  assert.deepEqual(dead, [
    {
      file: skill,
      line: 1,
      cited: '../../../../../apps/docs/missing.mdx#anchor',
    },
    { file: skill, line: 2, cited: 'scripts/ci/missing-guard.js' },
    { file: skill, line: 4, cited: './missing.md' },
    { file: skill, line: 4, cited: '../assets' },
    { file: skill, line: 4, cited: 'apps\\missing\\src' },
  ]);
});

test('resolves link targets that contain route-group parentheses', () => {
  assert.deepEqual(
    scan(
      {
        'apps/web/AGENTS.md':
          'Update [nav](src/app/[locale]/(dashboard)/[wsId]/navigation.tsx).',
      },
      ['apps/web/src/app/[locale]/(dashboard)/[wsId]/navigation.tsx']
    ),
    []
  );
});

test('ignores Markdown link examples inside inline code', () => {
  assert.deepEqual(
    scan({
      'AGENTS.md':
        'Use ``[sample](missing.md)`` and [actual](also-missing.md).',
    }),
    [missing('also-missing.md')]
  );
});

test('accepts queries, anchors, encoded spaces and literal percent signs', () => {
  assert.deepEqual(
    scan(
      {
        'AGENTS.md':
          '[read](README.md?plain=1#overview) [percent](rate%.md) [space](<a%20b.md>)',
      },
      ['README.md', 'rate%.md', 'a b.md']
    ),
    []
  );
});

test('preserves the outer marker around nested fence examples', () => {
  assert.deepEqual(
    scan({
      'AGENTS.md': [
        '````markdown',
        '```sh',
        '[example](missing.md)',
        '```',
        '~~~',
        '`scripts/ci/only-in-example.js`',
        '~~~',
        '````',
        '[actual](also-missing.md)',
      ].join('\n'),
    }),
    [{ file: 'AGENTS.md', line: 9, cited: 'also-missing.md' }]
  );
});

test('checks repository URLs and reference link definitions', () => {
  const deadUrl =
    'https://github.com/tutur3u/platform/blob/main/scripts/missing.js';
  assert.deepEqual(
    scan({
      'AGENTS.md': [
        '[missing][here] [missing](' + deadUrl + ')',
        '[here]: <missing.md> "title"',
        '[elsewhere](https://github.com/tutur3u/elsewhere/blob/main/example.md)',
      ].join('\n'),
    }),
    [missing(deadUrl), { file: 'AGENTS.md', line: 2, cited: '<missing.md>' }]
  );
});

test('accepts valid symlink descendants and flags dangling symlinks', (t) => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guidance-links-'));
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', rootDir, ...args]);
  git('init', '-q');
  fs.mkdirSync(path.join(rootDir, 'real'));
  fs.writeFileSync(path.join(rootDir, 'real', 'file.md'), '');
  fs.symlinkSync('real', path.join(rootDir, 'alias'));
  fs.symlinkSync('missing', path.join(rootDir, 'dangling'));
  fs.writeFileSync(
    path.join(rootDir, 'AGENTS.md'),
    '[good](alias/file.md) [bad](dangling)'
  );
  git('add', 'AGENTS.md', 'alias', 'dangling', 'real/file.md');
  assert.deepEqual(findDeadGuidancePaths({ rootDir }), [missing('dangling')]);
});

test('requires a reasoned exact exception for generated or historical paths', () => {
  const historical =
    'https://github.com/tutur3u/platform/blob/abcdef0/scripts/old.js';
  assert.deepEqual(
    scan({
      'scripts/check-agent-guidance-paths/allowlist.json': JSON.stringify({
        'apps/web/.next/types/routes.d.ts':
          'Produced by Next route type generation.',
        [historical]: 'Historical checker at the cited commit.',
      }),
      'AGENTS.md': [
        'Open `apps/web/.next/types/routes.d.ts` and [old](' +
          historical +
          ').',
        'Open [current](scripts/old.js).',
      ].join('\n'),
    }),
    [{ file: 'AGENTS.md', line: 2, cited: 'scripts/old.js' }]
  );
});

test('ignores third-party URLs, anchors, home paths and placeholders', () => {
  assert.deepEqual(
    scan({
      'AGENTS.md': [
        '[site](https://example.com/apps/docs/x.mdx) [home](~/.codex/x.md)',
        '[anchor](#section) `apps/<app>/AGENTS.md` `apps/*/src/page.tsx`',
      ].join('\n'),
    }),
    []
  );
});

test('accepts private pages listed in the docs-internal index', () => {
  assert.deepEqual(
    scan({
      'docs-internal/README.md':
        '| `docs-internal/build/devops/private-runbook.mdx` | Moved. |',
      'AGENTS.md': 'See `docs-internal/build/devops/private-runbook.mdx`.',
    }),
    []
  );
});

function reference(skill, name) {
  const rootDir = path.resolve(__dirname, '..');
  const file = `plugins/tuturuuu/skills/${skill}/references/${name}`;
  const commit = process.env.TUTURUUU_CHECK_COMMITTED_TREE;
  return commit
    ? require('./check-changed/committed-tree.js')
        .readGitTree(rootDir, commit)
        .readText(file)
    : fs.readFileSync(path.join(rootDir, file), 'utf8');
}

test('Meet runtime guidance points to the launcher and fixture receipt', () => {
  const text = reference('tuturuuu-realtime', 'realtime-services.md');
  assert.match(text, /meet-native-launcher\.mjs/);
  assert.match(text, /--fixture-receipt/);
  assert.doesNotMatch(
    text,
    /run `scripts\/ci\/meet-cloudflare-render\.runtime\.mjs`/
  );
});

test('PR runner guidance sends operators to the private control procedure', () => {
  const text = reference(
    'tuturuuu-development-tooling',
    'ci-tooling-patterns.md'
  );
  assert.ok(
    text.includes(
      'https://github.com/tutur3u/internal-docs/blob/main/apps/docs/build/devops/github-actions-runbook.mdx#pr-runner-pool-variable-canary-and-kill-switch'
    )
  );
});

test('Vercel incident guidance uses route diffs and drops the retired log query', () => {
  const text = reference('tuturuuu-rollout-recovery', 'perf-forensics.md');
  assert.match(text, /git diff --stat/);
  assert.doesNotMatch(text, /Web Vercel output routes|1,948/);
});

function commitFixture(t, files) {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guidance-snapshot-'));
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', ['-C', rootDir, ...args], {
      encoding: 'utf8',
    }).trim();
  git('init', '-q');
  git('config', 'user.name', 'vhpx');
  git('config', 'user.email', 'contact@vohoangphuc.com');
  git('config', 'core.hooksPath', path.join(rootDir, '.git', 'fixture-hooks'));
  const write = (file, value) => {
    const target = path.join(rootDir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, value);
  };
  for (const [file, value] of Object.entries(files)) write(file, value);
  git('add', '--', ...Object.keys(files));
  const commit = () => {
    git('commit', '-qm', 'test: snapshot fixture');
    return git('rev-parse', 'HEAD');
  };
  return { rootDir, git, write, commit };
}

test('push mode does not accept an untracked repair to a committed dead link', (t) => {
  const f = commitFixture(t, { 'AGENTS.md': '[broken](wanted.md)' });
  const commit = f.commit();
  f.write('wanted.md', 'local draft');
  assert.deepEqual(findDeadGuidancePaths({ rootDir: f.rootDir, commit }), [
    missing('wanted.md'),
  ]);
  assert.deepEqual(findDeadGuidancePaths({ rootDir: f.rootDir }), []);
});

test('push mode does not scan unrelated untracked guidance', (t) => {
  const f = commitFixture(t, { 'AGENTS.md': 'Existing guidance.' });
  const commit = f.commit();
  f.write('apps/contacts/AGENTS.md', '[broken](wanted.md)');
  assert.deepEqual(findDeadGuidancePaths({ rootDir: f.rootDir, commit }), []);
  assert.equal(findDeadGuidancePaths({ rootDir: f.rootDir }).length, 1);
});

test('push mode follows the committed symlink rather than a local retarget', (t) => {
  const f = commitFixture(t, {
    'AGENTS.md': '[target](alias/run.md)',
    'real/run.md': '',
  });
  const alias = path.join(f.rootDir, 'alias');
  fs.symlinkSync('real', alias);
  f.git('add', '--', 'alias');
  const good = f.commit();
  fs.unlinkSync(alias);
  fs.symlinkSync('missing', alias);
  f.git('add', '--', 'alias');
  const broken = f.commit();
  assert.deepEqual(
    findDeadGuidancePaths({ rootDir: f.rootDir, commit: good }),
    []
  );
  assert.deepEqual(
    findDeadGuidancePaths({ rootDir: f.rootDir, commit: broken }),
    [missing('alias/run.md')]
  );
});

test('uses the skill-local script before repository paths', () => {
  const file = 'plugins/tuturuuu/skills/demo/references/run.md';
  const localScript = 'plugins/tuturuuu/skills/demo/scripts/run.mjs';
  const text = { [file]: 'Run `scripts/run.mjs`.' };
  assert.deepEqual(scan(text, [localScript]), []);
});

test('an explicit repository link is required for a same-named root script', () => {
  const file = 'plugins/tuturuuu/skills/demo/references/run.md';
  const text = {
    [file]:
      'Run `scripts/run.mjs` or [`scripts/run.mjs`](../../../../../scripts/run.mjs).',
  };
  assert.deepEqual(scan(text, ['scripts/run.mjs']), [
    { file, line: 1, cited: 'scripts/run.mjs' },
  ]);
});

test('ignores blockquoted fenced examples and multiline inline code', () => {
  assert.deepEqual(
    scan({
      'AGENTS.md': [
        '> ```md',
        '> [example](missing.md)',
        '> ```',
        '',
        'Use ``an example',
        '[local](missing.md)`` and [real](also-missing.md).',
      ].join('\n'),
    }),
    [{ file: 'AGENTS.md', line: 6, cited: 'also-missing.md' }]
  );
});

test('checks pinned GitHub citations in their verified local commit', (t) => {
  const f = commitFixture(t, { 'scripts/old.md': '' });
  const commit = f.commit();
  fs.unlinkSync(path.join(f.rootDir, 'scripts/old.md'));
  const old = `https://github.com/tutur3u/platform/blob/${commit}/scripts/old.md`;
  f.write('AGENTS.md', `[historical](${old}) [current](scripts/old.md)`);
  assert.deepEqual(findDeadGuidancePaths({ rootDir: f.rootDir }), [
    missing('scripts/old.md'),
  ]);
});

test('large guidance fails before it is read and parsed', (t) => {
  const f = commitFixture(t, { 'AGENTS.md': 'x'.repeat(1024 * 1024 + 1) });
  const commit = f.commit();
  for (const ref of [undefined, commit]) {
    assert.throws(
      () => findDeadGuidancePaths({ rootDir: f.rootDir, commit: ref }),
      /AGENTS\.md exceeds/
    );
  }
  const { pairCodeMarkers } = require('./check-agent-guidance-paths.js');
  const markers = Array.from({ length: 4096 }, (_, index) => [
    { length: index + 1 },
  ]);
  let reads = 0;
  const counted = new Proxy(markers, {
    get(target, key, receiver) {
      if (/^\d+$/.test(String(key))) reads++;
      return Reflect.get(target, key, receiver);
    },
  });
  assert.equal(pairCodeMarkers(counted).size, 0);
  assert.ok(
    reads <= 2 * markers.length,
    `${reads} delimiter reads for ${markers.length} markers`
  );
});

test('the committed resolver visits a symlink before applying its parent segment', (t) => {
  const f = commitFixture(t, {
    'AGENTS.md': '[valid](alias) [dangling](invalid)',
    'deep/sub/keep.md': '',
    'deep/manual.md': '',
    'ok.md': '',
  });
  fs.symlinkSync('deep/sub', path.join(f.rootDir, 'inner'));
  fs.symlinkSync('inner/../manual.md', path.join(f.rootDir, 'alias'));
  fs.symlinkSync('missing/../ok.md', path.join(f.rootDir, 'invalid'));
  f.git('add', '--', 'inner', 'alias', 'invalid');
  const commit = f.commit();
  assert.deepEqual(findDeadGuidancePaths({ rootDir: f.rootDir, commit }), [
    missing('invalid'),
  ]);
});

test('a literal backtick in a heading cannot mask a link in the next block', () => {
  assert.deepEqual(
    scan({
      'AGENTS.md':
        '# Heading with a literal `\n[broken](missing.md) and `sample`.',
    }),
    [{ file: 'AGENTS.md', line: 2, cited: 'missing.md' }]
  );
});

test('ordinary changes select guidance only when they can affect a citation', (t) => {
  const { guidanceInputsChanged } = require('./check-agent-guidance-paths.js');
  const f = commitFixture(t, {
    'AGENTS.md': '[guide](apps/web/src/cited.ts) [proxy](alias/target.md)',
    'apps/web/src/cited.ts': '',
    'apps/web/src/uncited.ts': '',
    'one/target.md': '',
    'two/unrelated.md': '',
  });
  const alias = path.join(f.rootDir, 'alias');
  fs.symlinkSync('one', alias);
  f.git('add', '--', 'alias');
  f.commit();
  fs.unlinkSync(alias);
  fs.symlinkSync('two', alias);
  f.git('add', '--', 'alias');
  const commit = f.commit();
  const affected = (file, ref) =>
    guidanceInputsChanged({
      rootDir: f.rootDir,
      commit: ref,
      changes: [{ status: 'M', file }],
    });
  assert.equal(affected('apps/web/src/uncited.ts'), false);
  assert.equal(affected('apps/web/src/uncited.ts', commit), false);
  assert.equal(affected('apps/web/src/cited.ts'), true);
  assert.equal(affected('apps/web/src/cited.ts', commit), true);
  assert.equal(affected('alias', commit), true);
});

test('walks a skill-local code citation through symlinks before parent segments', (t) => {
  const skill = 'plugins/tuturuuu/skills/demo';
  const fixture = commitFixture(t, {
    [`${skill}/SKILL.md`]: 'Read `scripts/inner/../manual.md`.\n',
    [`${skill}/scripts/deep/manual.md`]: '# Manual\n',
    [`${skill}/scripts/deep/sub/.keep`]: '',
  });
  fs.symlinkSync(
    'deep/sub',
    path.join(fixture.rootDir, skill, 'scripts/inner')
  );
  fixture.git('add', '--', `${skill}/scripts/inner`);
  const commit = fixture.commit();
  for (const snapshot of [commit, undefined]) {
    assert.deepEqual(
      findDeadGuidancePaths({ rootDir: fixture.rootDir, commit: snapshot }),
      []
    );
  }
});

test('does not pair inline backticks across thematic breaks or setext underlines', () => {
  for (const boundary of [
    '___',
    '_ _ _',
    '***',
    '* * *',
    '---',
    '- - -',
    '-',
    '=',
    '===',
  ]) {
    assert.deepEqual(
      scan({
        'AGENTS.md': [
          'Literal unmatched ` marker',
          boundary,
          '[dead](missing.md) and `example`',
        ].join('\n'),
      }),
      [{ file: 'AGENTS.md', line: 3, cited: 'missing.md' }],
      boundary
    );
  }
});

test('CRLF thematic breaks and setext underlines prevent backtick pairing', () => {
  for (const boundary of ['___', '***', '---', '===']) {
    assert.deepEqual(
      scan({
        'AGENTS.md': [
          'Literal unmatched ` marker',
          boundary,
          '[dead](missing.md) and `example`',
        ].join('\r\n'),
      }),
      [{ file: 'AGENTS.md', line: 3, cited: 'missing.md' }],
      boundary
    );
  }
});

test('a symlink may bring a lexically outside citation inside the repo', (t) => {
  const fixture = commitFixture(t, {
    'AGENTS.md': '[inside](alias/../../missing.md) [outside](../outside.md)\n',
    'deep/sub/.keep': '',
  });
  fs.symlinkSync('deep/sub', path.join(fixture.rootDir, 'alias'));
  fixture.git('add', '--', 'alias');
  const commit = fixture.commit();
  for (const snapshot of [commit, undefined]) {
    assert.deepEqual(
      findDeadGuidancePaths({ rootDir: fixture.rootDir, commit: snapshot }),
      [missing('alias/../../missing.md')]
    );
  }
});

test('skips only exact root mirrors and node_modules directory segments', () => {
  const cases = [
    ['node_modules/pkg/AGENTS.md', false],
    ['apps/web/node_modules/pkg/AGENTS.md', false],
    ['apps/web/x_node_modules/pkg/AGENTS.md', true],
    ['apps/web/node_modules_suffix/pkg/AGENTS.md', true],
    ['.agent/AGENTS.md', false],
    ['.agents/AGENTS.md', false],
    ['skills/foo/SKILL.md', false],
    ['plugins/tuturuuu/skills/foo/SKILL.md', true],
    ['.claude/AGENTS.md', false],
    ['apps/web/.claude/AGENTS.md', true],
    ['apps/web/AGENTS.md', true],
  ];
  for (const [file, expected] of cases) {
    assert.equal(isGuidanceFile(file), expected, file);
  }
  const file = 'apps/web/x_node_modules/pkg/AGENTS.md';
  assert.deepEqual(scan({ [file]: '[broken](missing.md)' }), [
    { file, line: 1, cited: 'missing.md' },
  ]);
});

test('a missing file, a non-directory ancestor and a directory are harmless', (t) => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guidance-read-'));
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(rootDir, 'not-a-dir'), '');
  fs.mkdirSync(path.join(rootDir, 'AGENTS.md'));
  assert.deepEqual(
    findDeadGuidancePaths({
      rootDir,
      files: ['CLAUDE.md', 'not-a-dir/CLAUDE.md', 'AGENTS.md'],
    }),
    []
  );
});

function changeAfterMeasurement(t, target, change) {
  const { statSync, fstatSync } = fs;
  const { ino, dev } = statSync(target);
  let changed = false;
  const measure = (stat) => {
    if (!changed && stat.ino === ino && stat.dev === dev) {
      changed = true;
      change();
    }
    return stat;
  };
  t.mock.method(fs, 'statSync', (...args) => measure(statSync(...args)));
  t.mock.method(fs, 'fstatSync', (...args) => measure(fstatSync(...args)));
}

test('reads the same guidance file it measured when the name is replaced', (t) => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guidance-replace-'));
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));
  const target = path.join(rootDir, 'AGENTS.md');
  const replacement = path.join(rootDir, 'replacement');
  fs.writeFileSync(target, '[existing](README.md)');
  fs.writeFileSync(replacement, '[new](missing.md)');
  fs.writeFileSync(path.join(rootDir, 'README.md'), '');
  changeAfterMeasurement(t, target, () => fs.renameSync(replacement, target));
  assert.deepEqual(
    findDeadGuidancePaths({ rootDir, files: ['AGENTS.md'] }),
    []
  );
  assert.equal(fs.readFileSync(target, 'utf8'), '[new](missing.md)');
});

test('rejects growth past the 1 MiB limit after measuring the same file', (t) => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guidance-grow-'));
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));
  const target = path.join(rootDir, 'AGENTS.md');
  fs.writeFileSync(target, '');
  changeAfterMeasurement(t, target, () =>
    fs.truncateSync(target, 1024 * 1024 + 1)
  );
  assert.throws(
    () => findDeadGuidancePaths({ rootDir, files: ['AGENTS.md'] }),
    /AGENTS.md exceeds the 1048576-byte agent guidance limit/
  );
});
