const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const {
  ORDER_EXEMPT_VERSIONS,
  checkMigrationOrder,
  findDuplicateVersions,
  findNewestMigration,
  findOutOfOrderMigrations,
  parseAddedMigrations,
} = require('./check-migration-timestamps.js');

const SCRIPT = path.join(__dirname, 'check-migration-timestamps.js');
const MIGRATIONS_DIR = 'apps/database/supabase/migrations';
const BASE_MIGRATIONS = [
  '20260101000000_first.sql',
  '20260105000000_second.sql',
];

function git(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

function writeMigration(repo, filename) {
  const dir = path.join(repo, MIGRATIONS_DIR);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, filename), `-- ${filename}\n`);
}

function commitAll(repo, message) {
  git(repo, 'add', '-A');
  git(repo, 'commit', '--quiet', '--allow-empty', '-m', message);
}

/**
 * A clone whose origin's main holds BASE_MIGRATIONS, checked out on a
 * feature branch from that main.
 */
function setupRepo(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'migration-order-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const origin = path.join(root, 'origin.git');
  const repo = path.join(root, 'repo');
  git(root, 'init', '--quiet', '--bare', '--initial-branch=main', origin);
  git(root, 'clone', '--quiet', origin, repo);
  git(repo, 'config', 'user.name', 'Test');
  git(repo, 'config', 'user.email', 'test@example.com');
  git(repo, 'config', 'commit.gpgsign', 'false');
  git(repo, 'checkout', '--quiet', '-b', 'main');
  for (const filename of BASE_MIGRATIONS) writeMigration(repo, filename);
  commitAll(repo, 'base');
  git(repo, 'push', '--quiet', 'origin', 'main');
  git(repo, 'checkout', '--quiet', '-b', 'feature');
  return repo;
}

const PR_ENV = { GITHUB_BASE_REF: 'main', CI: 'true' };

test('a migration added after the base newest passes', (t) => {
  const repo = setupRepo(t);
  writeMigration(repo, '20260106000000_third.sql');
  commitAll(repo, 'add third');

  const result = checkMigrationOrder({ cwd: repo, env: PR_ENV });
  assert.deepEqual(result.newest, {
    filename: '20260105000000_second.sql',
    timestamp: '20260105000000',
  });
  assert.deepEqual(result.added, [
    `${MIGRATIONS_DIR}/20260106000000_third.sql`,
  ]);
  assert.deepEqual(result.outOfOrder, []);
});

test('a migration at or before the base newest fails', (t) => {
  const repo = setupRepo(t);
  writeMigration(repo, '20260103000000_late.sql');
  writeMigration(repo, '20260105000000_same_slot.sql');
  commitAll(repo, 'add out-of-order migrations');

  const result = checkMigrationOrder({ cwd: repo, env: PR_ENV });
  assert.deepEqual(result.outOfOrder, [
    '20260103000000_late.sql',
    '20260105000000_same_slot.sql',
  ]);
});

test('a rename to an older slot fails', (t) => {
  const repo = setupRepo(t);
  git(
    repo,
    'mv',
    `${MIGRATIONS_DIR}/20260105000000_second.sql`,
    `${MIGRATIONS_DIR}/20260103000000_second.sql`
  );
  commitAll(repo, 'rename second');

  const result = checkMigrationOrder({ cwd: repo, env: PR_ENV });
  assert.deepEqual(result.outOfOrder, ['20260103000000_second.sql']);
});

test('a PR without migrations passes', (t) => {
  const repo = setupRepo(t);
  fs.writeFileSync(path.join(repo, 'README.md'), 'docs\n');
  commitAll(repo, 'docs only');

  const result = checkMigrationOrder({ cwd: repo, env: PR_ENV });
  assert.deepEqual(result.added, []);
  assert.deepEqual(result.outOfOrder, []);
});

test('the base newest comes from the base tip, not the merge-base', (t) => {
  const repo = setupRepo(t);
  writeMigration(repo, '20260106000000_feature.sql');
  commitAll(repo, 'feature migration');
  // main advances past the feature's migration after the branch was cut.
  git(repo, 'checkout', '--quiet', 'main');
  writeMigration(repo, '20260107000000_main.sql');
  commitAll(repo, 'main migration');
  git(repo, 'push', '--quiet', 'origin', 'main');
  git(repo, 'checkout', '--quiet', 'feature');

  const result = checkMigrationOrder({ cwd: repo, env: PR_ENV });
  assert.equal(result.newest.timestamp, '20260107000000');
  assert.deepEqual(result.outOfOrder, ['20260106000000_feature.sql']);
});

test('a shallow PR checkout fetches and deepens the base ref', (t) => {
  const repo = setupRepo(t);
  writeMigration(repo, '20260103000000_late.sql');
  commitAll(repo, 'late');
  commitAll(repo, 'second feature commit');
  git(repo, 'push', '--quiet', 'origin', 'feature');

  const shallow = path.join(path.dirname(repo), 'shallow');
  git(
    path.dirname(repo),
    'clone',
    '--quiet',
    '--depth=1',
    '--branch=feature',
    `file://${path.join(path.dirname(repo), 'origin.git')}`,
    shallow
  );

  const result = checkMigrationOrder({ cwd: shallow, env: PR_ENV });
  assert.deepEqual(result.outOfOrder, ['20260103000000_late.sql']);
});

test('the CLI names the files and base newest timestamp', (t) => {
  const repo = setupRepo(t);
  writeMigration(repo, '20260102000000_stale.sql');
  commitAll(repo, 'stale');

  const result = spawnSync('node', [SCRIPT], {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, ...PR_ENV },
  });
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /20260102000000_stale\.sql/u);
  assert.match(result.stderr, /newest migration on main \(20260105000000/u);
});

test('outside a pull request in CI the order check is skipped', (t) => {
  const repo = setupRepo(t);
  assert.deepEqual(checkMigrationOrder({ cwd: repo, env: { CI: 'true' } }), {
    skipped: 'no pull request base ref',
  });
});

test('name-status parsing keeps only added and renamed-to migrations', () => {
  const output = [
    `A\t${MIGRATIONS_DIR}/20260106000000_new.sql`,
    `R087\t${MIGRATIONS_DIR}/20260105000000_old.sql\t${MIGRATIONS_DIR}/20260104000000_old.sql`,
    `A\t${MIGRATIONS_DIR}/nested/20260106000000_ignored.sql`,
    `A\t${MIGRATIONS_DIR}/README.md`,
  ].join('\n');
  assert.deepEqual(parseAddedMigrations(output), [
    `${MIGRATIONS_DIR}/20260106000000_new.sql`,
    `${MIGRATIONS_DIR}/20260104000000_old.sql`,
  ]);
  assert.equal(findNewestMigration([]), null);
});

const NEWEST = {
  filename: '20261030131100_apply_creator_grant_checks.sql',
  timestamp: '20261030131100',
};
const inDir = (filename) => `${MIGRATIONS_DIR}/${filename}`;

test('the exemption list is exactly the reviewed quarantine version', () => {
  assert.deepEqual([...ORDER_EXEMPT_VERSIONS], ['20261030130950']);
  assert.ok(Object.isFrozen(ORDER_EXEMPT_VERSIONS));
});

test('the exempt out-of-order version passes', () => {
  assert.deepEqual(
    findOutOfOrderMigrations(
      [inDir('20261030130950_quarantine_orphan_role_permissions.sql')],
      NEWEST
    ),
    []
  );
});

test('any other out-of-order version still fails', () => {
  assert.deepEqual(
    findOutOfOrderMigrations(
      [
        inDir('20261030130950_quarantine_orphan_role_permissions.sql'),
        inDir('20261030130949_neighbor_below.sql'),
        inDir('20261030130951_neighbor_above.sql'),
        inDir('20261030131100_equal_to_newest.sql'),
        inDir('20260101000000_ancient.sql'),
      ],
      NEWEST
    ),
    [
      '20260101000000_ancient.sql',
      '20261030130949_neighbor_below.sql',
      '20261030130951_neighbor_above.sql',
      '20261030131100_equal_to_newest.sql',
    ]
  );
});

test('the exemption cannot match by prefix, glob or substring', () => {
  for (const entry of ORDER_EXEMPT_VERSIONS) {
    assert.match(entry, /^\d{14}$/u);
  }
  // The version is the full 14-digit prefix, so longer or shorter lookalikes
  // and glob characters never extract as the exempt version.
  assert.deepEqual(
    findOutOfOrderMigrations(
      [
        inDir('202610301309500_prefix_extension.sql'),
        inDir('2026103013095_prefix_truncation.sql'),
        inDir('2026103013095*_glob.sql'),
        inDir('20261030130950*_glob_suffix.sql'),
      ],
      NEWEST
    ),
    []
  );
  // A different version that merely contains the exempt one is not exempt.
  assert.deepEqual(
    findOutOfOrderMigrations([inDir('20261030130950_x.sql')], NEWEST),
    []
  );
  assert.equal(
    ORDER_EXEMPT_VERSIONS.some((entry) => entry === '20261030130951'),
    false
  );
});

function runPrChecker(repo) {
  return spawnSync(process.execPath, [SCRIPT], {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, ...PR_ENV },
  });
}

test('CLI accepts an inherited future migration without hiding new migration checks', (t) => {
  const repo = setupRepo(t);
  writeMigration(repo, '29990101000000_inherited.sql');
  commitAll(repo, 'future base fact');
  git(repo, 'push', '--quiet', 'origin', 'HEAD:main');
  fs.writeFileSync(path.join(repo, 'README.md'), 'unrelated change\n');
  commitAll(repo, 'unrelated PR');
  const result = runPrChecker(repo);
  assert.equal(result.status, 0, result.stderr);
});

test('CLI rejects a newly added future migration', (t) => {
  const repo = setupRepo(t);
  writeMigration(repo, '29990101000000_new.sql');
  commitAll(repo, 'future addition');
  const result = runPrChecker(repo);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /29990101000000_new.sql/);
});

test('CLI rejects a renamed future migration', (t) => {
  const repo = setupRepo(t);
  git(
    repo,
    'mv',
    inDir('20260105000000_second.sql'),
    inDir('29990101000000_renamed.sql')
  );
  commitAll(repo, 'future rename');
  const result = runPrChecker(repo);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /29990101000000_renamed.sql/);
});

test('CLI still rejects a new migration below the latest base version', (t) => {
  const repo = setupRepo(t);
  writeMigration(repo, '20260103000000_late.sql');
  commitAll(repo, 'out of order');
  const result = runPrChecker(repo);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /do not sort after/);
});

// The CLI outside a pull request: every file is checked, the order check skips.
function runCli(repo) {
  const env = { ...process.env, CI: 'true' };
  delete env.GITHUB_BASE_REF;
  return spawnSync('node', [SCRIPT], { cwd: repo, encoding: 'utf8', env });
}

test('two migrations sharing a version fail and are both named', (t) => {
  const repo = setupRepo(t);
  writeMigration(repo, '20260106000000_alpha.sql');
  writeMigration(repo, '20260106000000_beta.sql');

  const result = runCli(repo);
  assert.equal(result.status, 1, result.stdout);
  assert.match(
    result.stderr,
    /20260106000000: 20260106000000_alpha\.sql, 20260106000000_beta\.sql/u
  );
});

test('a pull request renaming a migration onto a base version fails', (t) => {
  const repo = setupRepo(t);
  // The rename is a delete plus an add, so only the base file shares its version.
  const [first] = BASE_MIGRATIONS;
  const version = first.slice(0, 14);
  git(
    repo,
    'mv',
    `${MIGRATIONS_DIR}/20260105000000_second.sql`,
    `${MIGRATIONS_DIR}/${version}_second.sql`
  );
  commitAll(repo, 'rename second onto first');

  const result = runPrChecker(repo);
  assert.equal(result.status, 1, result.stdout);
  assert.match(
    result.stderr,
    new RegExp(
      `${version}: ${first.replace('.', '\\.')}, ${version}_second\\.sql`,
      'u'
    )
  );
});

test('every colliding set is named, before the future-date check', (t) => {
  const repo = setupRepo(t);
  writeMigration(repo, '20260106000000_alpha.sql');
  writeMigration(repo, '20260106000000_beta.sql');
  writeMigration(repo, '20990101000000_later.sql');
  writeMigration(repo, '20990101000000_later_too.sql');

  const result = runCli(repo);
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /20260106000000: /u);
  assert.match(
    result.stderr,
    /20990101000000: 20990101000000_later\.sql, 20990101000000_later_too\.sql/u
  );
  assert.doesNotMatch(result.stderr, /future timestamps/u);
});

test('a version shared with an existing base migration fails', (t) => {
  const repo = setupRepo(t);
  writeMigration(repo, `${BASE_MIGRATIONS[1].slice(0, 14)}_again.sql`);

  const result = runCli(repo);
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /20260105000000: .*_again\.sql/u);
});

test('a pull request adding a colliding version fails', (t) => {
  const repo = setupRepo(t);
  writeMigration(repo, '20260106000000_alpha.sql');
  writeMigration(repo, '20260106000000_beta.sql');
  // The order exemption never exempts a version from being unique.
  const [exempt] = ORDER_EXEMPT_VERSIONS;
  writeMigration(repo, `${exempt}_quarantine.sql`);
  writeMigration(repo, `${exempt}_clash.sql`);
  commitAll(repo, 'collision');

  const result = spawnSync('node', [SCRIPT], {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, ...PR_ENV },
  });
  assert.equal(result.status, 1, result.stdout);
  assert.match(
    result.stderr,
    /20260106000000: 20260106000000_alpha\.sql, 20260106000000_beta\.sql/u
  );
  assert.match(
    result.stderr,
    new RegExp(
      `${exempt}: ${exempt}_clash\\.sql, ${exempt}_quarantine\\.sql`,
      'u'
    )
  );
});

test('unique versions pass', (t) => {
  const repo = setupRepo(t);
  writeMigration(repo, '20260106000000_alpha.sql');
  writeMigration(repo, '20260106000001_beta.sql');

  const result = runCli(repo);
  assert.equal(result.status, 0, result.stderr);
});

test('duplicate versions are grouped exactly by the 14-digit version', () => {
  assert.deepEqual(
    findDuplicateVersions([
      '20260107000000_d.sql',
      '20260106000000_b.sql',
      '20260106000000_a.sql',
      '20260106000000_notes.md',
      '20260106000001_a.sql',
      '20260107000000_c.sql',
      '20260107000000_c_copy.sql',
      'README.md',
    ]),
    [
      {
        version: '20260106000000',
        filenames: ['20260106000000_a.sql', '20260106000000_b.sql'],
      },
      {
        version: '20260107000000',
        filenames: [
          '20260107000000_c.sql',
          '20260107000000_c_copy.sql',
          '20260107000000_d.sql',
        ],
      },
    ]
  );
  assert.deepEqual(
    findDuplicateVersions(['20260106000000_a.sql', '20260106000001_a.sql']),
    []
  );
});

test('check:changed runs this check whenever a migration is touched', () => {
  const { selectLocalChecks } = require('./ci/check-map.js');
  for (const file of [
    `${MIGRATIONS_DIR}/20260106000000_alpha.sql`,
    `${MIGRATIONS_DIR}/20260106000000_beta.sql`,
  ])
    assert.ok(selectLocalChecks([file]).has('migration-timestamps'), file);
});

test('sparse and full PR checks report the same additions and invalid renames', (t) => {
  const { readWorkflow } = require('./ci/workflow-yaml-test-helper');
  const checkout = readWorkflow('check-migration-timestamps.yml').jobs[
    'check-timestamps'
  ].steps[0].with;
  assert.equal(checkout['sparse-checkout-cone-mode'], false);
  const patterns = checkout['sparse-checkout'].trim().split('\n');
  for (const rename of [false, true]) {
    const repo = setupRepo(t);
    const script = 'scripts/check-migration-timestamps.js';
    fs.mkdirSync(path.join(repo, 'scripts'));
    fs.copyFileSync(SCRIPT, path.join(repo, script));
    fs.writeFileSync(path.join(repo, 'outside.txt'), 'untouched');
    const name = rename
      ? '20260104000000_renamed.sql'
      : '20260106000000_added.sql';
    if (rename)
      fs.renameSync(
        path.join(repo, MIGRATIONS_DIR, BASE_MIGRATIONS[0]),
        path.join(repo, MIGRATIONS_DIR, name)
      );
    else writeMigration(repo, name);
    commitAll(repo, 'migration fixture');
    const check = () => {
      const { added } = checkMigrationOrder({ cwd: repo, env: PR_ENV });
      const { status, stdout, stderr } = spawnSync(process.execPath, [script], {
        cwd: repo,
        encoding: 'utf8',
        env: { ...process.env, ...PR_ENV },
      });
      return {
        added,
        status,
        stdout: stdout.replace(/^Current time: .*$/m, 'Current time: <clock>'),
        stderr,
      };
    };
    const full = check();
    assert.deepEqual(full.added, [MIGRATIONS_DIR + '/' + name]);
    assert.equal(full.status, rename ? 1 : 0, full.stdout + full.stderr);
    if (rename)
      assert.ok(
        full.stderr.includes(name) && full.stderr.includes('do not sort after')
      );
    else assert.match(full.stdout, /All 1 new migration/);
    git(repo, 'sparse-checkout', 'set', '--no-cone', ...patterns);
    assert.equal(fs.existsSync(path.join(repo, 'outside.txt')), false);
    assert.deepEqual(check(), full);
  }
});
