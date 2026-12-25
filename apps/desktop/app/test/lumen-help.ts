import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

/** The real program, if the caller names one. Every entry is made up. */
export const REAL_ENGINE = process.env.LUMEN_ENGINE;

/** The version that this program of Lumen names. */
export function versionOf(program: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'lumen-version-'));
  try {
    const { stdout, stderr } = spawnSync(program, ['--version'], {
      encoding: 'utf8',
      env: { HOME: folder, LUMEN_HOME: folder, LUMEN_KEYCHAIN: 'off' },
    });
    const version = /\d+\.\d+\.\d+/.exec(stdout ?? '')?.[0];
    assert.ok(version, `The program names no version: ${stderr}`);
    return version;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Whether this program of Lumen is from before a version. */
export const isOlder = (program: string, than: string): boolean =>
  versionOf(program).localeCompare(than, 'en', { numeric: true }) < 0;

const GUARDIAN = fileURLToPath(
  new URL('../engine/guardian.cjs', import.meta.url)
);

/**
 * Behaves as Lumen's engine does at its start: the same files, the same first
 * answers, and a process of its own beside it.
 */
const STAND_IN = `
const { spawn } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { join } = require('node:path');
const home = process.env.LUMEN_HOME;
if (process.env.STUBBORN) process.on('SIGTERM', () => {});
const token = 'a'.repeat(43);
const helper = spawn('/bin/sleep', ['600'], { stdio: 'ignore' });
createServer((request, response) => {
  const known = request.headers['x-lumen-token'] === token;
  response.writeHead(known ? 200 : 401, { 'content-type': 'application/json' });
  response.end(JSON.stringify(known ? { dataDir: home, env: process.env, helper: helper.pid } : {}));
}).listen(Number(process.argv[4]), '127.0.0.1', function () {
  writeFileSync(join(home, 'session-token'), token);
  writeFileSync(join(home, 'lumen.pid'), JSON.stringify({ pid: process.pid, port: this.address().port, open: false }));
});
`;

export function aFolder(t: test.TestContext): string {
  const folder = mkdtempSync(join(tmpdir(), 'lumen-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

/** A program that starts a guardian as the engine's does, then a stand-in. */
export function aProgram(t: test.TestContext, engine = STAND_IN): string {
  const folder = aFolder(t);
  copyFileSync(GUARDIAN, join(folder, 'guardian.cjs'));
  writeFileSync(join(folder, 'stand-in.cjs'), engine);
  const program = join(folder, 'lumen');
  writeFileSync(
    program,
    `#!/bin/sh
if [ "$1" = desktop-guardian ]; then
  [ "$3" = keychain ] || export LUMEN_KEYCHAIN=off
  exec '${process.execPath}' '${join(folder, 'guardian.cjs')}' "$0" "$2" "$4"
fi
if [ "$BUN_BE_BUN" = 1 ]; then shift 2; exec '${process.execPath}' "$@"; fi
exec '${process.execPath}' '${join(folder, 'stand-in.cjs')}' "$@"
`
  );
  chmodSync(program, 0o700);
  return program;
}

export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function until(
  probe: () => boolean | Promise<boolean>,
  ms = 10_000
): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await probe()) return true;
    await sleep(50);
  }
  return false;
}
