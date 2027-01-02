import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse, prove, summary } from './queue-workflow-proof.mjs';
import { compare, PRODUCT, READ } from './queue-workflow-rules.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const TYPES = '.github/workflows/type-check.yaml';
const CACHE = '.github/actions/run-with-turbo-remote-cache/action.yaml';
const WEB = 'apps/web/package.json';
const HELPER = 'scripts/ci/helper.js';
const live = Object.fromEntries(
  READ.map((path) => [path, readFileSync(join(root, path), 'utf8')])
);
const comment = { [TYPES]: `# A comment\n${live[TYPES]}` };

function repository(t) {
  const dir = mkdtempSync(join(tmpdir(), 'queue-workflow-git-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const options = ['user.name=t', 'user.email=t@t.invalid'];
  options.push('commit.gpgsign=false', 'core.hooksPath=/dev/null');
  const flags = options.flatMap((option) => ['-c', option]);
  const git = (args) =>
    execFileSync('git', [...flags, ...args], {
      cwd: dir,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    });
  const commit = (files = {}) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    git(['add', '-A']);
    git(['commit', '-qm', 'change']);
    return git(['rev-parse', 'HEAD']).trim();
  };
  git(['init', '-q', '-b', 'main']);
  const base = commit({ ...live, [WEB]: 'a', [CACHE]: 'a', [HELPER]: 'a\n' });
  const blob = (revision, path) =>
    git(['rev-parse', `${revision}:${path}`]).trim();
  return { dir, git, commit, base, blob };
}
// The list as a reader sees it in a terminal.
const read = (result, base = 'b', head = 'h') =>
  summary({ base, head, result, escaped: false });

test('lists every changed file with its old and new contents', (t) => {
  const { dir, git, commit, base, blob } = repository(t);
  renameSync(join(dir, HELPER), join(dir, 'scripts/ci/renamed.js'));
  mkdirSync(join(dir, 'docs'));
  symlinkSync('../scripts/ci/renamed.js', join(dir, 'docs/link.md'));
  const head = commit({
    ...comment,
    [WEB]: 'type-check: true',
    [CACHE]: 'b',
    'apps/web/src/page.tsx': 'b',
    'apps/docs/page.mdx': 'b',
  });
  const result = prove({ git, base, head });
  assert.deepEqual(result.problems, []);
  const text = read(result, base, head);
  const [, likely, others, docs] =
    /old and new contents\n([\s\S]*?)### All other changed files\n([\s\S]*?)### Changed documentation pages\n([\s\S]*?)### /u.exec(
      text
    );
  const row = (path) => `${path}: ${blob(base, path)} -> ${blob(head, path)}\n`;
  for (const path of [WEB, CACHE]) assert.ok(likely.includes(`- ${row(path)}`));
  assert.ok(likely.includes(`- PROTECTED ${row(TYPES)}`));
  assert.ok(likely.includes(`- ${HELPER}: ${blob(base, HELPER)} -> none\n`));
  assert.ok(likely.includes('- scripts/ci/renamed.js: none -> '));
  assert.ok(others.includes('- apps/web/src/page.tsx: none -> '));
  const page = blob(head, 'apps/docs/page.mdx');
  assert.ok(docs.includes(`- apps/docs/page.mdx: none -> ${page}\n`));
  const link = blob(head, 'docs/link.md');
  assert.ok(docs.includes(`- docs/link.md: none -> ${link} (120000)\n`));
  assert.equal(result.files.length, 8);
  assert.equal(text.match(/^- /gmu).length, 8);
  assert.ok(text.includes('+# A comment'));
  assert.match(text, /^## To read\n/u);
});

test('a reading holds for exactly one list', (t) => {
  const { dir, git, commit, base } = repository(t);
  const print = (from, files) => {
    git(['checkout', '-q', from]);
    const head = commit({ ...comment, ...files });
    const { problems, fingerprint } = prove({ git, base: from, head });
    assert.deepEqual(problems, []);
    assert.match(fingerprint, /^[a-f0-9]{64}$/u);
    return [fingerprint, head];
  };
  const [first] = print(base, { [CACHE]: 'b' });
  const seen = new Set([first]);
  const differs = (fingerprint) => {
    assert.ok(!seen.has(fingerprint));
    seen.add(fingerprint);
  };
  // Another action, page, mode or path.
  differs(print(base, { [CACHE]: 'c' })[0]);
  differs(print(base, { [CACHE]: 'b', 'docs/a.md': 'b' })[0]);
  const [, head] = print(base, { [CACHE]: 'b' });
  git(['checkout', '-q', head]);
  chmodSync(join(dir, CACHE), 0o755);
  differs(prove({ git, base, head: commit() }).fingerprint);

  // The same change on a later main keeps it, unless main executes other files.
  git(['checkout', '-q', base]);
  const unrelated = commit({ 'apps/web/src/page.tsx': 'main moved' });
  assert.equal(print(unrelated, { [CACHE]: 'b' })[0], first);
  for (const path of ['scripts/ci/queue-workflow-rules.mjs', WEB, HELPER]) {
    git(['checkout', '-q', base]);
    const other = commit({ [path]: `${live[path] ?? 'a'}\n\n` });
    const [next] = print(other, { [CACHE]: 'b' });
    differs(next);
    // Without a rebase the same files come together, so the reading is the same.
    if (path === HELPER)
      assert.equal(prove({ git, base: other, head }).fingerprint, next);
  }

  // The Git settings of the reader do not matter.
  git(['config', 'diff.orderFile', join(dir, 'order')]);
  writeFileSync(join(dir, 'order'), 'scripts/*\n');
  git(['config', 'diff.renames', 'copies']);
  assert.equal(prove({ git, base, head }).fingerprint, first);
});

test('a change of the rules and a new action pin need their own reading', () => {
  const notices = (path, from, to) =>
    compare(
      { ...live, [path]: live[path].replace(from, () => to) },
      live,
      parse
    );
  const rules = notices(
    'scripts/ci/queue-workflow-rules.mjs',
    'problem(`${where} can hide a failure`)',
    'notice(`${where} can hide a failure`)'
  );
  assert.deepEqual(rules.changed, ['scripts/ci/queue-workflow-rules.mjs']);
  assert.match(
    rules.notices.join(),
    /changes what judges other pull requests/u
  );
  const pin = notices(
    TYPES,
    /actions\/checkout@[a-f0-9]{40}/u,
    `actions/checkout@${'a'.repeat(40)}`
  );
  assert.match(pin.notices.join(), /changes "[^"]+" before a judging step/u);
});

test('refuses a change that an older copy of main has judged', (t) => {
  const { git, commit, base } = repository(t);
  const head = commit(comment);
  git(['checkout', '-q', base]);
  const unrelated = commit({ 'docs/a.md': 'main moved' });
  assert.deepEqual(prove({ git, base: unrelated, head }).problems, []);
  for (const path of READ) {
    git(['checkout', '-q', base]);
    const moved = commit({ [path]: `${live[path]}\n` });
    assert.deepEqual(prove({ git, base: moved, head }).problems, [
      `Rebase onto main first. Main has changed ${path}`,
    ]);
  }
});

test('refuses a file that main has changed too', (t) => {
  const { git, commit, base } = repository(t);
  const head = commit({ ...comment, [CACHE]: 'a\nb' });
  git(['checkout', '-q', base]);
  const moved = commit({ [CACHE]: 'b\na' });
  assert.deepEqual(prove({ git, base: moved, head }).problems, [
    `Rebase onto main first. Main has changed ${CACHE}`,
  ]);
});

test('shows what main has changed since the branch started', (t) => {
  const { git, commit, base, blob } = repository(t);
  const head = commit(comment);
  git(['checkout', '-q', base]);
  const moved = commit({ [CACHE]: 'b', 'apps/web/src/page.tsx': 'b' });
  const result = prove({ git, base: moved, head });
  assert.deepEqual(result.problems, []);
  const text = read(result, moved, head);
  const [, rows] = /what the checks can execute\n\n([\s\S]*?)\n\n/u.exec(text);
  assert.equal(
    rows,
    `- ${CACHE}: ${blob(base, CACHE)} -> ${blob(moved, CACHE)}`
  );

  git(['checkout', '-q', base]);
  const many = Array.from({ length: 1001 }, (_, i) => [`many/${i}`, 'x']);
  const far = commit(Object.fromEntries(many));
  assert.match(
    prove({ git, base: far, head }).problems.join(),
    /Main has changed more than 1000 files/u
  );
});

test('everything except product folders counts as executed', () => {
  for (const path of [
    ...READ,
    CACHE,
    WEB,
    'package.json',
    'bun.lock',
    'patches/a.patch',
    'packages/sdk/src/index.ts',
    'apps/web/vitest.config.ts',
    'apps/web/scripts/build.mjs',
    'apps/web/cloudflare/vite.ts',
    'apps/web/src.ts',
    'apps/docs/scripts/build.mjs',
    'apps/mobile/package.json',
    'new-folder/a.js',
  ])
    assert.ok(!PRODUCT.test(path), path);
  for (const path of [
    'apps/web/src',
    'apps/web/src/page.tsx',
    'apps/docs/page.mdx',
    'docs/a.md',
  ])
    assert.ok(PRODUCT.test(path), path);
});

test('refuses a protected file that is a link or can be executed', (t) => {
  const { dir, git, commit, base } = repository(t);
  chmodSync(join(dir, TYPES), 0o755);
  const mode = commit();
  assert.throws(() => prove({ git, base, head: mode }), /not a regular file/u);
  rmSync(join(dir, TYPES));
  symlinkSync('ci-plan.yaml', join(dir, TYPES));
  const link = commit();
  assert.throws(() => prove({ git, base, head: link }), /not a regular file/u);
});

test('refuses more than a reader can read', (t) => {
  const { git, commit, base } = repository(t);
  const long = { [TYPES]: `${live[TYPES]}\n# ${'x'.repeat(200_000)}` };
  const script = 'scripts/ci/land-main.mjs';
  const big = commit({ [script]: `${live[script]}//${'x'.repeat(310_000)}` });
  const tooLong = prove({ git, base, head: big });
  assert.match(tooLong.problems.join(), /too long to read/u);
  assert.equal(tooLong.diff, '');
  git(['checkout', '-q', base]);
  const line = commit(long);
  const started = performance.now();
  assert.deepEqual(prove({ git, base, head: line }).problems, []);
  assert.ok(performance.now() - started < 10_000);
  git(['checkout', '-q', base]);
  const many = Array.from({ length: 1000 }, (_, i) => [`many/${i}`, 'x']);
  const head = commit({ ...comment, ...Object.fromEntries(many) });
  assert.match(
    prove({ git, base, head }).problems.join(),
    /more than 1000 files/u
  );
});

test('runs only for the open head of a pull request to main', (t) => {
  const { dir, git, commit, base } = repository(t);
  const head = commit(comment);
  git(['remote', 'add', 'origin', dir]);
  const { fingerprint } = prove({ git, base, head });
  const request = {
    state: 'open',
    base: { ref: 'main' },
    head: { sha: head, repo: { full_name: 'tutur3u/platform' } },
  };
  const run = (answer, env = {}, status = 200) => {
    const mock = `globalThis.fetch = async () => new Response(${JSON.stringify(JSON.stringify(answer))}, { status: ${status} })`;
    const done = spawnSync(
      process.execPath,
      [
        '--import',
        `data:text/javascript,${encodeURIComponent(mock)}`,
        join(root, 'scripts/ci/queue-workflow-proof.mjs'),
      ],
      {
        cwd: dir,
        encoding: 'utf8',
        env: {
          ...process.env,
          GITHUB_SHA: base,
          HEAD: head,
          PULL_REQUEST: '1',
          READER: 'Review A',
          READING: fingerprint,
          GITHUB_STEP_SUMMARY: join(dir, 'summary.md'),
          ...env,
        },
      }
    );
    return [done.status, done.stdout + done.stderr];
  };
  const [code, output] = run(request);
  assert.equal(code, 0, output);
  assert.match(output, /1 changed files/u);
  const passed = readFileSync(join(dir, 'summary.md'), 'utf8');
  assert.match(passed, /^## Passed: #1\n/u);
  assert.ok(passed.includes(`Reader: Review A. Fingerprint: ${fingerprint}.`));
  assert.match(passed, /does not show who read it/u);
  for (const READING of ['', 'YES', `${fingerprint} `, '0'.repeat(64)]) {
    writeFileSync(join(dir, 'summary.md'), '');
    const [status, text] = run(request, { READING });
    assert.equal(status, 1);
    assert.match(text, /^::error::The fingerprint does not belong to/mu);
    const refused = readFileSync(join(dir, 'summary.md'), 'utf8');
    assert.match(refused, /^## Refused: #1\n/u);
    assert.ok(!refused.includes(fingerprint));
  }
  for (const READER of [undefined, '', ' ', 'a', '<b>x</b>', 'a\nb'])
    assert.match(
      run(request, { READER })[1],
      /Expected the name of the reader/u
    );
  for (const wrong of [
    { ...request, state: 'closed' },
    { ...request, base: { ref: 'other' } },
    { ...request, head: { ...request.head, sha: base } },
    { ...request, head: { ...request.head, repo: { full_name: 'a/b' } } },
    { ...request, head: { ...request.head, repo: null } },
  ]) {
    const [status, text] = run(wrong);
    assert.equal(status, 1);
    assert.match(text, /is not the head of an open pull request #1/u);
  }
  assert.match(run(request, {}, 500)[1], /GitHub answered 500/u);
  for (const env of [{ HEAD: 'main' }, { PULL_REQUEST: '1/x' }])
    assert.match(run(request, env)[1], /Expected a pull request number/u);
  const same = run(
    { ...request, head: { ...request.head, sha: base } },
    { HEAD: base }
  );
  assert.equal(same[0], 1);
  assert.match(same[1], /^::error::No protected file is changed$/mu);

  const deep = ['-'.repeat(240), '-'.repeat(240), '-'.repeat(200)].join('/');
  const many = Array.from({ length: 990 }, (_, i) => [`${deep}${i}`, 'x']);
  const long = commit(Object.fromEntries(many));
  const hidden = run(
    { ...request, head: { ...request.head, sha: long } },
    { HEAD: long }
  );
  assert.equal(hidden[0], 1);
  assert.match(hidden[1], /summary is too long to show/u);
});

test('prints the list for a reader in a clean checkout of main', (t) => {
  const { dir, git, commit, base } = repository(t);
  const head = commit({ ...comment, [WEB]: 'b' });
  git(['remote', 'add', 'origin', dir]);
  const script = join(root, 'scripts/ci/queue-workflow-proof.mjs');
  const print = (args = ['7', head, 'Review A']) => {
    const done = spawnSync(process.execPath, [script, ...args], {
      cwd: dir,
      encoding: 'utf8',
    });
    return [done.status, done.stdout + done.stderr];
  };
  // In the checkout of the candidate its own rules would judge it.
  assert.match(print()[1], /No protected file is changed/u);
  git(['checkout', '-q', base]);
  const [code, text] = print();
  assert.equal(code, 0, text);
  assert.ok(text.includes(`- ${WEB}: `));
  assert.ok(text.includes(`git diff --no-renames ${base} ${head}\n`));
  const { fingerprint } = prove({ git, base, head });
  assert.ok(text.includes(`\nFingerprint: ${fingerprint}\n`));
  assert.ok(
    text.endsWith(
      `\ngh workflow run queue-workflow-proof.yaml --repo tutur3u/platform --ref main -f pull_request=7 -f head=${head} -f reader='Review A' -f reading=${fingerprint}\n`
    )
  );
  for (const args of [
    [head],
    ['7', 'main', 'Review A'],
    ['x', head, 'Review A'],
    ['7', head],
    ['7', head, "a'; true '"],
    ['7', head, 'Review', 'A'],
  ])
    assert.match(print(args)[1], /Usage: node/u);
  writeFileSync(join(dir, HELPER), 'dirty');
  assert.match(print()[1], /Use a clean checkout of main/u);
});

test('text from a pull request cannot shape the summary', () => {
  const name =
    'a\n::stop-commands::b <img src=x> [x](http://x) @all `c` ##[error]';
  const result = {
    files: [{ path: name, old: 'none', next: 'x' }],
    moved: [{ path: name, old: 'none', next: 'x' }],
    changed: [],
    problems: [],
    notices: [name],
    diff: '+```\n+````\n+</details>\n+a\u202eb\u200bc\u001b[2K\r\n',
  };
  const text = summary({ base: 'b', head: 'h', pull: '1', result });
  const rows = text.split('\n').filter((line) => line.startsWith('- '));
  assert.equal(rows.length, 3);
  for (const row of rows) {
    assert.doesNotMatch(row, /(?<!\\)[<[\]()@`:]/u);
    assert.doesNotMatch(row, /##\[|\\#\\#\\\[/u);
  }
  assert.doesNotMatch(text, /^::/mu);
  assert.doesNotMatch(read(result), /^::|##\[/mu);
  assert.ok(
    text.includes('\n`````diff\n+```\n+````\n+</details>\n+a?b?c?[2K?\n`````\n')
  );
});

test('reads plain YAML and keeps its text', () => {
  assert.deepEqual(
    parse("on: { a: }\nv: [1.10, 1.2.3, 20, 'yes', true, a-b, x-2026]\n"),
    { on: { a: null }, v: ['1.10', '1.2.3', 20, 'yes', true, 'a-b', 'x-2026'] }
  );
});

for (const [reason, text, expected] of [
  ['a duplicate key', 'a: 1\nb: 2\na: 3', /duplicate key "a"/u],
  ['a duplicate key in other case', 'a: 1\nA: 3', /duplicate key "A"/u],
  ['a nested duplicate key', 'x: [{ if: a, if: b }]', /duplicate key "if"/u],
  ['a word that can be a boolean', 'a: yes', /ambiguous value "yes"/u],
  ['a boolean in other case', 'a: TRUE', /ambiguous value "TRUE"/u],
  ['a value that can be null', 'a: ~', /ambiguous value "~"/u],
  ['an octal number', 'a: 010', /ambiguous value "010"/u],
  ['a hexadecimal number', 'a: 0x1F', /ambiguous value "0x1F"/u],
  ['a base 60 number', 'a: 1:20', /ambiguous value "1:20"/u],
  ['a number with separators', 'a: 1_000', /ambiguous value "1_000"/u],
  ['an exponent', 'a: 1e3', /ambiguous value "1e3"/u],
  ['a date', 'a: 2026-01-01', /ambiguous value "2026-01-01"/u],
  ['a merge key', 'a: { <<: { b: c } }', /ambiguous value "<<"/u],
  ['a key that is no text', '1: a', /a key is not plain text/u],
  ['an anchor', 'a: &x b', /an anchor or tag/u],
  ['an alias', 'a: *x', /an alias/u],
  ['a tag', 'a: !!str b', /an anchor or tag/u],
  ['two documents', 'a: 1\n---\na: 2', /one YAML document/u],
  ['no document', '', /empty, too large/u],
  ['an oversized file', `a: ${'x'.repeat(256 * 1024)}`, /too large/u],
])
  test(`refuses YAML with ${reason}`, () => {
    assert.throws(() => parse(text), expected);
  });
