// The formatting step with the installed Oxfmt, so the tests follow its real
// exit codes.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { runChecks } = require('../check-changed.js');
const { planChecks } = require('./plan.js');

const OXFMT = path.resolve(__dirname, '../../node_modules/.bin/oxfmt');
const GOOD = "const a = 'x';\n";
const BAD = 'const  a = "x"\n';
const CONFIG = { singleQuote: true, ignorePatterns: ['apps/lumen/app/**'] };

function check(t, files, { config = JSON.stringify(CONFIG), remove } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxfmt-step-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, '.oxfmtrc.json'), config);
  for (const [file, source] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), source);
  }
  const { steps } = planChecks(
    Object.keys(files).map((file) => ({ file, status: 'M' })),
    {
      root,
      workspaces: [],
      base: null,
      branch: 'fix/format',
      oxfmtBinary: OXFMT,
      exists: (file) => fs.existsSync(path.join(root, file)),
      hasVitest: () => false,
      readMeetDurableRoomTests: () => [],
      readSource: (file) => fs.readFileSync(path.join(root, file), 'utf8'),
    }
  );
  if (remove) fs.rmSync(path.join(root, remove));
  const lines = [];
  const [result] = runChecks(
    steps.filter((step) => step.id === 'oxfmt'),
    { root, spawn: spawnSync },
    (line) => lines.push(line)
  );
  return { ...result, log: lines.join('\n') };
}

const EXCLUDED = 'apps/lumen/app/desktop/a.ts';

test('a change with only excluded files is skipped with the reason', (t) => {
  const result = check(t, { [EXCLUDED]: BAD, 'apps/lumen/app/b.ts': GOOD });
  assert.equal(result.status, 'skip', result.log);
  assert.match(result.log, /^skip oxfmt check \(2 files\)/);
  assert.match(result.log, /\.oxfmtrc\.json .* excludes every changed file/);
  assert.ok(result.log.includes(EXCLUDED));
});

test('included files are checked beside excluded ones', (t) => {
  const good = check(t, { [EXCLUDED]: BAD, 'scripts/a.js': GOOD });
  assert.equal(good.status, 'pass', good.log);
  const bad = check(t, { [EXCLUDED]: GOOD, 'scripts/a.js': BAD });
  assert.equal(bad.status, 'fail');
  assert.match(bad.log, /scripts\/a\.js/);
});

test('every other Oxfmt error fails the step', (t) => {
  // Oxfmt reads arguments as globs, so route folders must match literally.
  for (const file of ['scripts/a.js', 'apps/a/src/[locale]/(b)/{-$c}/d.ts'])
    assert.equal(check(t, { [file]: BAD }).status, 'fail', file);
  const syntax = check(t, { 'scripts/a.js': 'const = = ;\n' });
  assert.equal(syntax.status, 'fail');
  const config = check(t, { [EXCLUDED]: GOOD }, { config: '{bad' });
  assert.equal(config.status, 'fail');
  // A file that vanished is unmatched as well, but nothing excluded it.
  const gone = check(t, { 'scripts/a.js': GOOD }, { remove: 'scripts/a.js' });
  assert.equal(gone.status, 'fail');
});
