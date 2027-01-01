// Run only with the disposable hosted builder and its pinned baseline Bun.
import assert from 'node:assert/strict';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { hash, pin } from './approval.mjs';

const runtime = process.env.INTEL_BUN;
const program = resolve('dist/service/lumen-darwin-x64');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.platform, 'darwin');
assert.equal(process.arch, 'x64');
assert.equal(hash(readFileSync(program)), pin.engineHash);
assert.equal(
  hash(readFileSync(runtime)),
  'c35307c7d45d65c5a385a58c4a6cb0bb9499e4e626abdee207c177a77ba666ab'
);

const dir = mkdtempSync('/private/tmp/ttr.XXXXXXXX');
const data = join(dir, 'data');
const stock = join(dir, 'stock');
const marker = join(dir, 'seen');
const local = join(dir, 'listen');
const fixture = join(dir, 'fixture.cjs');
const base = {
  HOME: dir,
  TMPDIR: dir,
  LUMEN_HOME: data,
  LUMEN_KEYCHAIN: 'off',
  LUMEN_OFFLINE: '1',
  PATH: '/usr/bin:/bin',
};
// With no supported service command, the public service returns exactly this
// answer. A signal, hang, another refusal or a side effect fails the check.
const refusal = {
  status: 1,
  stdout: '',
  stderr: 'Service unavailable\n',
  marker: false,
  socket: false,
};
test.after(() => rmSync(dir, { recursive: true, force: true }));
// Node runs this hook at once, so what it needs stands above it.
test.before(() => {
  mkdirSync(data, { mode: 0o700 });
  writeFileSync(
    fixture,
    'require("node:fs").writeFileSync(' + JSON.stringify(marker) + ', "")'
  );
  writeFileSync(join(dir, 'control.js'), "console.log('control');");
  const build = `const result = await Bun.build({
    entrypoints: ['./control.js'], target: 'bun',
    compile: { target: 'bun-darwin-x64-baseline', executablePath: process.execPath,
      outfile: './stock', autoloadDotenv: false, autoloadBunfig: false,
      autoloadTsconfig: false, autoloadPackageJson: false }
  }); if (!result.success) process.exit(1);`;
  execFileSync(runtime, ['-e', build], { cwd: dir, env: base, stdio: 'pipe' });
  assert.deepEqual(observe(stock, [], {}), {
    status: 0,
    stdout: 'control\n',
    stderr: '',
    marker: false,
    socket: false,
  });
  assert.deepEqual(observe(program, [], {}), refusal);
});

function observe(file, args, settings) {
  rmSync(marker, { force: true });
  rmSync(local, { force: true });
  const result = spawnSync(file, args, {
    cwd: '/',
    env: { ...base, ...settings },
    encoding: 'utf8',
    timeout: 8000,
    killSignal: 'SIGKILL',
  });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    marker: existsSync(marker),
    socket: existsSync(local),
  };
}

for (const [name, settings, args, changed] of [
  ['BUN_BE_BUN', { BUN_BE_BUN: '1' }, [fixture], (r) => r.marker],
  ['BUN_OPTIONS', { BUN_OPTIONS: '--preload ' + fixture }, [], (r) => r.marker],
  [
    'BUN_INSPECT_PRELOAD',
    { BUN_INSPECT_PRELOAD: fixture, BUN_OPTIONS: '--smol' },
    [],
    (r) => r.marker,
  ],
  [
    'BUN_INSPECT',
    { BUN_INSPECT: 'ws+unix://' + local + '?wait=1' },
    [],
    (r) => r.socket,
  ],
  [
    'BUN_INTERNAL_WEBVIEW_HOST',
    { BUN_INTERNAL_WEBVIEW_HOST: 'x' },
    [],
    (r) => Number.isInteger(r.status) && r.status !== 0,
  ],
  [
    'BUN_JSC',
    { BUN_JSC_thereIsNoSuchOption: '1' },
    [],
    (r) => Number.isInteger(r.status) && r.status !== 0,
  ],
]) {
  test(name + ' changes the control only', () => {
    assert(
      changed(observe(stock, args, settings)),
      'No effect on the stock runtime'
    );
    assert.deepEqual(observe(program, args, settings), refusal);
  });
}

test('BUN_INSPECT_CONNECT_TO changes the control only', async (t) => {
  const path = join(dir, 'connect');
  let calls = 0;
  const listener = createServer((socket) => {
    calls++;
    socket.destroy();
  });
  listener.listen(path);
  await once(listener, 'listening');
  t.after(() => listener.close());
  for (const file of [stock, program]) {
    calls = 0;
    const child = spawn(file, [], {
      cwd: '/',
      env: { ...base, BUN_INSPECT_CONNECT_TO: 'unix://' + path },
      timeout: 8000,
      killSignal: 'SIGKILL',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (bytes) => {
      out += bytes;
    });
    child.stderr.on('data', (bytes) => {
      err += bytes;
    });
    const [code, signal] = await once(child, 'close');
    await sleep(200);
    if (file === stock) {
      assert.equal(signal, null);
      assert.equal(code, 0);
      assert.equal(out, 'control\n');
      assert(calls > 0, 'Short-lived control never connected');
    } else
      assert.deepEqual(
        [calls, code, signal, out, err],
        [0, 1, null, '', refusal.stderr]
      );
  }
});
