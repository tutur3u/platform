import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

/** The real program, if the caller names one. Every entry is made up. */
export const REAL_ENGINE = process.env.LUMEN_ENGINE;

/** Lets the app's own clock, which no change of the date moves, run ahead. */
export function later(t: test.TestContext, ms: number) {
  const now = performance.now.bind(performance);
  t.mock.method(performance, 'now', () => now() + ms);
}

const GUARDIAN = fileURLToPath(
  new URL('../engine/guardian.cjs', import.meta.url)
);

/**
 * Behaves as Lumen's engine does at its start: the same files, the same first
 * answers, and a process of its own beside it.
 */
const STAND_IN = `
const { execFileSync, spawn } = require('node:child_process');
const { chmodSync, existsSync, openSync, readFileSync, renameSync, writeFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { dirname, join } = require('node:path');
const home = process.env.LUMEN_HOME;
if (process.env.STUBBORN) process.on('SIGTERM', () => {});
// The start of a database that an engine has set up, with its format in it.
const file = join(home, 'lumen.db');
if (!existsSync(file)) {
  const start = Buffer.alloc(4096);
  start.write('SQLite format 3');
  start.writeUInt32BE(23, 60);
  writeFileSync(file, start);
}
// It keeps this open for as long as it runs.
openSync(file, 'r');
const since = execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(process.pid)], { encoding: 'utf8', env: { LC_ALL: 'C', TZ: 'UTC' } });
const startedAt = new Date(since.trim() + ' UTC').toISOString();
const token = require('node:crypto').randomBytes(32).toString('base64url');
const helper = spawn('/bin/sleep', ['600'], { stdio: 'ignore' });
// What a test puts into the folder of the data counts instead.
const told = (name, usual) => { try { return JSON.parse(readFileSync(join(home, name), 'utf8')); } catch { return usual; } };
createServer((request, response) => {
  const known = request.headers['x-lumen-token'] === token;
  if (known && request.url === '/fixture/exit75') process.exit(75);
  // So many questions about answers get none at all.
  const asks = ['/api/answers', '/api/held'].includes(request.url);
  const silent = asks ? told('silent.json', 0) : 0;
  if (silent > 0) return writeFileSync(join(home, 'silent.json'), JSON.stringify(silent - 1));
  // A first project that was deleted refuses what is asked in its name.
  const gone = request.url === '/api/answers' && !request.headers['x-lumen-project'] && told('deleted.json', false);
  response.writeHead(known ? (gone ? 410 : told('status.json', 200)) : 401, { 'content-type': 'application/json' });
  const answers = told('answers.json', []);
  if (known && request.url === '/api/answers') return response.end(JSON.stringify(answers));
  const isOpen = ({ state }) => state === 'waiting' || state === 'writing';
  const held = () => answers.filter(isOpen).map(() => ({ why: 'answering', project: null }));
  if (known && request.url === '/api/held') return response.end(JSON.stringify(Array.isArray(answers) ? held() : answers));
  response.end(JSON.stringify(known ? { dataDir: home, version: told('meta.json', {}).contract ? undefined : '0.0.1', desktopService: 1, background: false, format: 23, env: process.env, helper: helper.pid, ...told('meta.json', {}) } : {}));
}).listen(Number(process.argv[4]), '127.0.0.1', function () {
  writeFileSync(join(home, 'session-token'), token);
  // From here on the folder around the data has other rights.
  const rights = told('closes.json', 0);
  if (rights) chmodSync(dirname(home), rights);
  // A test may end this at any moment, so the file is there whole or not at all.
  const note = join(home, 'lumen.pid');
  writeFileSync(note + '.new', JSON.stringify({ pid: process.pid, startedAt, port: this.address().port, open: false }));
  renameSync(note + '.new', note);
});
`;

/** What the stand-in with this data says from now on. */
export function letSay(
  data: string,
  name:
    | 'status.json'
    | 'meta.json'
    | 'answers.json'
    | 'closes.json'
    | 'deleted.json'
    | 'silent.json',
  value: unknown
): void {
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, name), JSON.stringify(value));
}

/** By its real place: the app opens no folder that a link leads to. */
export function aFolder(t: test.TestContext): string {
  const folder = mkdtempSync(join(realpathSync(tmpdir()), 'lumen-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

/**
 * A program that starts a guardian as the engine's does, then a stand-in. The
 * guardian of a Mac's engine passes on the number that says why it refused.
 */
export function aProgram(
  t: test.TestContext,
  engine = STAND_IN,
  before = ''
): string {
  const folder = aFolder(t);
  const guardian = readFileSync(GUARDIAN, 'utf8');
  writeFileSync(join(folder, 'guardian.cjs'), guardian);
  writeFileSync(join(folder, 'stand-in.cjs'), before + engine);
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

/**
 * What still runs of a program from `aProgram`, its guardian included. An engine
 * that ends before it writes its number is found too.
 */
export function runningOf(program: string): string[] {
  // On a busy Mac the list is longer than the megabyte that is usual here. One
  // cut short, or none at all, would say that nothing runs.
  const { error, status, stdout } = spawnSync(
    '/bin/ps',
    ['-axww', '-o', 'pid=,args='],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
  );
  if (error) throw error;
  assert.equal(status, 0);
  return stdout.split('\n').filter((line) => line.includes(dirname(program)));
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
