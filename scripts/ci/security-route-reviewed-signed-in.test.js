const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  digest,
  matchesReviewedSignedIn,
} = require('./security-route-reviewed-signed-in');

const route = 'apps/web/src/app/api/reviewed/route.ts';
const yearPlan = 'apps/web/src/legacy-api-routes/ai/objects/year-plan/route.ts';
const guard = 'apps/web/src/lib/guard.ts';
const contents = 'export const GET = wrapped();';
const guardContents = 'export const wrapped = () => checkSession(handler);';
const now = Date.parse('2026-12-10T17:30:00Z');
const entry = {
  digest: digest(contents),
  imports: { [guard]: digest(guardContents) },
  scope: 'GET requires a session',
  reviewer: 'reviewer',
  review_by: '2027-01-09',
};

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reviewed-route-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  write(root, guard, guardContents);
  return root;
}

function write(root, relativePath, source) {
  const file = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, source);
}

test('signed-in reviews accept today and up to 30 UTC calendar days out', (t) => {
  const root = fixture(t);
  assert.equal(
    matchesReviewedSignedIn(root, route, contents, entry, now),
    true
  );
  assert.equal(
    matchesReviewedSignedIn(
      root,
      route,
      contents,
      { ...entry, review_by: '2026-12-10' },
      now
    ),
    true
  );
});

test('signed-in reviews reject expired, overly distant and invalid dates', (t) => {
  const root = fixture(t);
  for (const review_by of [
    '2026-12-09',
    '2027-01-10',
    '2026-11-31',
    '2026-12-10T00:00:00Z',
  ]) {
    assert.equal(
      matchesReviewedSignedIn(
        root,
        route,
        contents,
        { ...entry, review_by },
        now
      ),
      false,
      review_by
    );
  }
});

test('signed-in reviews reject each missing field and malformed metadata', (t) => {
  const root = fixture(t);
  for (const field of Object.keys(entry)) {
    const incomplete = { ...entry };
    delete incomplete[field];
    assert.equal(
      matchesReviewedSignedIn(root, route, contents, incomplete, now),
      false,
      field
    );
  }
  for (const invalid of [
    { scope: ' ' },
    { reviewer: 1 },
    { imports: [] },
    { imports: {} },
    { imports: { '../outside.ts': digest(guardContents) } },
    { imports: { [route]: digest(contents) } },
  ]) {
    assert.equal(
      matchesReviewedSignedIn(
        root,
        route,
        contents,
        { ...entry, ...invalid },
        now
      ),
      false
    );
  }
});

test('signed-in reviews reject a changed route, changed import and missing import', (t) => {
  const root = fixture(t);
  assert.equal(
    matchesReviewedSignedIn(root, route, contents + '\n', entry, now),
    false
  );
  write(root, guard, guardContents + '\n');
  assert.equal(
    matchesReviewedSignedIn(root, route, contents, entry, now),
    false
  );
  fs.unlinkSync(path.join(root, guard));
  assert.equal(
    matchesReviewedSignedIn(root, route, contents, entry, now),
    false
  );
});

test('signed-in reviews hash only a regular import file, opened without following symlinks', (t) => {
  const root = fixture(t);
  const absolute = path.join(root, guard);
  assert.equal(
    matchesReviewedSignedIn(root, route, contents, entry, now),
    true
  );

  const target = path.join(root, 'apps/web/src/lib/guard-target.ts');
  fs.renameSync(absolute, target);
  fs.symlinkSync(target, absolute);
  assert.equal(
    matchesReviewedSignedIn(root, route, contents, entry, now),
    false
  );

  fs.unlinkSync(absolute);
  assert.equal(
    matchesReviewedSignedIn(root, route, contents, entry, now),
    false
  );

  fs.mkdirSync(absolute);
  assert.equal(
    matchesReviewedSignedIn(root, route, contents, entry, now),
    false
  );
});

test('signed-in reviews reject a FIFO import without waiting for a writer', (t) => {
  const root = fixture(t);
  fs.unlinkSync(path.join(root, guard));
  execFileSync('mkfifo', [path.join(root, guard)]);
  // A blocking open would stall the process, so the check runs in a child
  // with a timeout and a hang fails this test instead of the suite.
  const result = spawnSync(
    process.execPath,
    [
      '-e',
      `const { matchesReviewedSignedIn } = require(${JSON.stringify(
        require.resolve('./security-route-reviewed-signed-in')
      )});
      process.stdout.write(String(matchesReviewedSignedIn(${JSON.stringify(
        root
      )}, ${JSON.stringify(route)}, ${JSON.stringify(contents)}, ${JSON.stringify(
        entry
      )}, ${now})));`,
    ],
    { encoding: 'utf8', timeout: 10_000 }
  );
  assert.equal(result.error, undefined, 'the check returned without blocking');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'false');
});

test('signed-in reviews fail closed on a read error and close the opened handle', (t) => {
  const root = fixture(t);
  const opened = [];
  const closed = [];
  const { closeSync, openSync } = fs;
  t.mock.method(fs, 'openSync', (...args) => {
    const fd = openSync(...args);
    opened.push(fd);
    return fd;
  });
  t.mock.method(fs, 'closeSync', (fd) => {
    closed.push(fd);
    closeSync(fd);
  });
  const reads = [];
  t.mock.method(fs, 'readFileSync', (target) => {
    reads.push(target);
    throw Object.assign(new Error('read failed'), { code: 'EIO' });
  });

  assert.equal(
    matchesReviewedSignedIn(root, route, contents, entry, now),
    false
  );
  assert.equal(opened.length, 1);
  assert.deepEqual(closed, opened);
  // Reading by path again would reopen the race the single handle closes.
  assert.equal(reads.length, 1);
  assert.equal(typeof reads[0], 'number');
  assert.equal(reads[0], opened[0]);
});

test('signed-in reviews reject a matching import whose handle is not a regular file', (t) => {
  const root = fixture(t);
  assert.equal(
    matchesReviewedSignedIn(root, route, contents, entry, now),
    true
  );

  const opened = [];
  const closed = [];
  const { closeSync, openSync } = fs;
  t.mock.method(fs, 'openSync', (...args) => {
    const fd = openSync(...args);
    opened.push(fd);
    return fd;
  });
  t.mock.method(fs, 'closeSync', (fd) => {
    closed.push(fd);
    closeSync(fd);
  });
  t.mock.method(fs, 'fstatSync', () => ({ isFile: () => false }));
  const read = t.mock.method(fs, 'readFileSync');

  assert.equal(
    matchesReviewedSignedIn(root, route, contents, entry, now),
    false
  );
  assert.equal(read.mock.callCount(), 0);
  assert.equal(opened.length, 1);
  assert.deepEqual(closed, opened);
});

test('the scanner counts signed-in reviews separately and continues reporting year-plan', (t) => {
  const root = fixture(t);
  const scripts = path.join(root, 'scripts/ci');
  fs.mkdirSync(scripts, { recursive: true });
  for (const file of fs.readdirSync(__dirname)) {
    if (
      file.startsWith('security-route-') &&
      file.endsWith('.js') &&
      !file.endsWith('.test.js')
    ) {
      fs.copyFileSync(path.join(__dirname, file), path.join(scripts, file));
    }
  }
  const registry = 'scripts/ci/security-route-reviewed-signed-in.js';
  fs.appendFileSync(
    path.join(root, registry),
    `\nmodule.exports.REVIEWED_SIGNED_IN_ROUTES = ${JSON.stringify({
      [route]: {
        ...entry,
        review_by: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
      },
    })};\n`
  );
  const baseline = 'scripts/ci/security-route-baseline.json';
  write(
    root,
    baseline,
    JSON.stringify([{ file: route, digest: entry.digest }])
  );
  write(root, route, contents);
  write(
    root,
    yearPlan,
    'export const POST = withWebAiProviderPolicy(handler);'
  );
  const git = (...args) => execFileSync('git', args, { cwd: root });
  git('init', '--quiet');
  git('add', '--', 'apps');
  const scan = (...args) =>
    spawnSync(
      process.execPath,
      ['scripts/ci/security-route-permissions.js', ...args],
      {
        cwd: root,
        encoding: 'utf8',
      }
    );

  const reviewed = scan();
  assert.equal(reviewed.status, 1);
  assert.match(reviewed.stdout, /1 reviewed-signed-in\./);
  assert.match(reviewed.stdout, /1 new finding\(s\)\./);
  assert.ok(reviewed.stderr.includes(yearPlan));
  assert.ok(!reviewed.stderr.includes(route));

  write(root, guard, guardContents + '\n');
  const stale = scan();
  assert.equal(stale.status, 1);
  assert.match(stale.stdout, /0 reviewed-signed-in\./);
  assert.match(stale.stdout, /2 new finding\(s\)\./);
  assert.ok(stale.stderr.includes(route));

  const rewrite = scan('--write-baseline');
  assert.equal(rewrite.status, 0);
  assert.match(rewrite.stdout, /1 entries written/);
  assert.deepEqual(
    JSON.parse(fs.readFileSync(path.join(root, baseline), 'utf8')).map(
      ({ file }) => file
    ),
    [yearPlan]
  );
});
