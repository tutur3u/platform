const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  missingPermissionHelper,
  scanInventory,
} = require('./security-route-permissions');
test('flags a route with no permission helper', () => {
  assert.equal(
    missingPermissionHelper(
      'export async function GET() { return Response.json({}); }'
    ),
    true
  );
});
test('accepts supported permission helpers at call sites', () => {
  for (const helper of [
    'getPermissions',
    'withSessionAuth',
    'withWorkspaceAuth',
    'requireWorkspacePermission',
  ]) {
    assert.equal(
      missingPermissionHelper(`export const GET = ${helper}({});`),
      false
    );
  }
});
test('accepts a supported helper called with a type argument', () => {
  assert.equal(
    missingPermissionHelper('export const GET = withSessionAuth<Params>(fn);'),
    false
  );
  assert.equal(
    missingPermissionHelper(
      'export const GET = withSessionAuth<{ wsId: string }>(fn);'
    ),
    false
  );
});

test('a generic reference without a call cannot hide an unguarded route', () => {
  for (const source of [
    'const handler = withSessionAuth<Params>;',
    'const handler = unrelated<Params>(fn);',
    'const text = "withSessionAuth<Params>(fn)";',
    '// withSessionAuth<Params>(fn)',
  ]) {
    assert.equal(missingPermissionHelper(source), true);
  }
});

test('comments, strings and bare imports cannot hide an unguarded route', () => {
  for (const prefix of [
    '// getPermissions({});\n',
    '/* withSessionAuth({}) */\n',
    'const text = "getPermissions({})";\n',
    'import { getPermissions } from "helper";\n',
  ]) {
    assert.equal(
      missingPermissionHelper(`${prefix}export async function GET() {}`),
      true
    );
  }
});

test('inventory exceptions cannot hide a changed or moved route', () => {
  const { newFindings } = require('./security-route-permissions');
  const original = {
    file: 'apps/web/src/app/api/a/route.ts',
    digest: 'before',
  };
  assert.deepEqual(newFindings([original], [original]), []);
  assert.equal(
    newFindings([{ ...original, digest: 'after' }], [original]).length,
    1
  );
  assert.equal(
    newFindings(
      [{ ...original, file: 'apps/web/src/app/api/b/route.ts' }],
      [original]
    ).length,
    1
  );
});

function repository(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'route-inventory-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), 'export async function GET() {}\n');
  }
  execFileSync('git', ['init', '--quiet'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });
  return root;
}

test('the inventory does not depend on git path pattern settings', (t) => {
  const routes = [
    'apps/web/src/app/api/a/route.ts',
    'apps/web/src/legacy-api-routes/b/c/route.ts',
  ];
  // Its own app: a Mac keeps `api` and `API` of one app in the same folder.
  const root = repository(t, [...routes, 'apps/admin/src/app/API/d/route.ts']);
  const normal = scanInventory(root);
  assert.deepEqual(
    normal.entries.map(({ file }) => file),
    routes
  );
  // The script filters the listing again, which can hide a setting that git
  // received. So this git also notes the settings it is given.
  const bin = path.join(root, '.git', 'bin');
  const received = path.join(bin, 'received');
  fs.mkdirSync(bin);
  fs.writeFileSync(
    path.join(bin, 'git'),
    [
      '#!/bin/sh',
      `env | grep '^GIT_.*_PATHSPECS=' >> "$(dirname "$0")/received"`,
      'PATH=${PATH#*:}',
      'exec git "$@"',
      '',
    ].join('\n'),
    { mode: 0o755 }
  );
  const { PATH } = process.env;
  for (const name of [
    'GIT_LITERAL_PATHSPECS',
    'GIT_GLOB_PATHSPECS',
    'GIT_NOGLOB_PATHSPECS',
    'GIT_ICASE_PATHSPECS',
  ]) {
    process.env[name] = '1';
    process.env.PATH = `${bin}${path.delimiter}${PATH}`;
    try {
      assert.deepEqual(scanInventory(root), normal, name);
    } finally {
      delete process.env[name];
      process.env.PATH = PATH;
    }
    assert.equal(fs.readFileSync(received, 'utf8'), '', name);
  }
});

test('an inventory without route files fails both route checks', (t) => {
  // The backend app matches the listing, but the inventory leaves it out.
  const root = repository(t, [
    'README.md',
    'apps/backend/src/app/api/a/route.ts',
  ]);
  assert.throws(() => scanInventory(root), /lists no route files/);
  const check = (script, ...args) =>
    spawnSync(process.execPath, [path.join(__dirname, script), ...args], {
      cwd: root,
      encoding: 'utf8',
    });
  const report = path.join(root, 'report.json');
  assert.equal(check('security-route-permissions.js', report).status, 1);
  assert.equal(
    check('security-route-changes.js', 'HEAD', root, report).status,
    2
  );
  assert.equal(fs.existsSync(report), false);
});

test('the summary fails on a finding and names no file', (t) => {
  const run = (root, ...args) => {
    const { status, stderr, stdout } = spawnSync(
      process.execPath,
      [path.join(__dirname, 'security-route-permissions.js'), ...args],
      { cwd: root, encoding: 'utf8' }
    );
    return { output: stdout + stderr, status };
  };
  const found = repository(t, ['apps/web/src/app/api/a/route.ts']);
  const summary = run(found, '--summary');
  assert.equal(summary.status, 1);
  assert.match(summary.output, /: 1 new finding\(s\)\./);
  assert.doesNotMatch(summary.output, /route\.ts|apps\//);
  assert.equal(fs.existsSync(path.join(found, '--summary')), false);
  assert.match(run(found).output, /apps\/web\/src\/app\/api\/a\/route\.ts/);

  const broken = repository(t, ['apps/web/src/app/api/a/route.ts']);
  fs.rmSync(path.join(broken, 'apps/web/src/app/api/a/route.ts'));
  const failed = run(broken, '--summary');
  assert.equal(failed.status, 1);
  assert.match(failed.output, /could not run/);
  assert.doesNotMatch(failed.output, /route\.ts|apps\//);
});
