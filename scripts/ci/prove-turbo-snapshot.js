// Run after installing the pinned CLI. Use a fresh repository so only the
// exported snapshot can supply a warm hit.
const { execFileSync } = require('node:child_process');
const { generateKeyPairSync } = require('node:crypto');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pack, restore } = require('./turbo-snapshot');

const cli = path.resolve('node_modules/.bin/turbo');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prove-turbo-'));
const cwd = path.join(root, 'repo');
const cache = path.join(cwd, '.turbo/cache');
const archive = path.join(root, 'archive');
const env = {
  HOME: root,
  PATH: process.env.PATH,
  CI: 'true',
  TURBO_TELEMETRY_DISABLED: '1',
  NO_COLOR: '1',
};
const write = (name, body) => fs.writeFileSync(path.join(cwd, name), body);
function run(label, expected) {
  const start = performance.now();
  const output = execFileSync(
    cli,
    ['run', 'test', '--cache=local:rw', '--output-logs=hash-only'],
    { cwd, env, encoding: 'utf8', timeout: 30000 }
  );
  const elapsed = Math.round(performance.now() - start);
  const summary = /Cached:\s+(\d+) cached,\s+(\d+) total/.exec(output);
  assert.ok(summary, output);
  assert.equal(Number(summary[1]), expected, output);
  assert.equal(Number(summary[2]), 1);
  assert.equal(
    fs.readFileSync(path.join(cwd, 'result.txt'), 'utf8'),
    fs.readFileSync(path.join(cwd, 'input.txt'), 'utf8')
  );
  console.log(
    label + ' ' + summary[1] + '/' + summary[2] + ' hits in ' + elapsed + ' ms'
  );
}
try {
  fs.mkdirSync(cwd);
  fs.mkdirSync(archive);
  const pkg = {
    name: 'snapshot-proof',
    version: '1.0.0',
    private: true,
    packageManager: 'npm@10.9.2',
    scripts: { test: 'node copy.js' },
  };
  write('package.json', JSON.stringify(pkg));
  write(
    'package-lock.json',
    JSON.stringify({
      name: pkg.name,
      version: pkg.version,
      lockfileVersion: 3,
      packages: { '': { name: pkg.name, version: pkg.version } },
    })
  );
  write(
    'turbo.json',
    JSON.stringify({
      tasks: {
        test: { inputs: ['input.txt', 'copy.js'], outputs: ['result.txt'] },
      },
    })
  );
  write('copy.js', "require('node:fs').copyFileSync('input.txt','result.txt')");
  write('input.txt', 'first');
  write('.gitignore', '.turbo/\nresult.txt\n');
  execFileSync('git', ['init', '-q'], { cwd, env });
  execFileSync('git', ['add', '.'], { cwd, env });
  run('cold', 0);
  const { publicKey, privateKey: key } = generateKeyPairSync('ed25519');
  const options = { family: 'type-check', scope: 'main', code: 'proof' };
  assert.equal(pack({ ...options, source: cache, target: archive, key }), true);
  const clear = () => {
    fs.rmSync(path.join(cwd, '.turbo'), { recursive: true, force: true });
    fs.unlinkSync(path.join(cwd, 'result.txt'));
  };
  clear();
  const load = () =>
    restore({ ...options, source: archive, target: cache, publicKey });
  load();
  run('restored', 1);
  clear();
  load();
  write('input.txt', 'changed');
  run('changed', 0);
  clear();
  fs.writeFileSync(path.join(archive, 'index.json'), '{}');
  assert.throws(load);
  run('damaged archive', 0);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
