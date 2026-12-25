// Usage: public-start.mjs APP NEW_FOLDER, on a hosted Mac only.
// Puts the app into Applications and opens it for the first time, as a person
// does, without an argument or variable that the app could notice. Nobody
// answers a question of macOS here, so one that covers the start makes this
// fail. A script copied the app and not a browser, so macOS doesn't ask about a
// file from the internet, and this check says nothing about that question.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { DATA_NAME, PRODUCT, readInfo } from './app-info.mjs';

// Only the two variables together stand for a hosted machine.
if (
  process.env.GITHUB_ACTIONS !== 'true' ||
  process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
  process.platform !== 'darwin'
)
  throw new Error('This check installs an app: hosted Macs only');
const [source, folder] = process.argv.slice(2).map((path) => resolve(path));
if (!folder) throw new Error('An app and a new folder are required');

const app = join('/Applications', `${PRODUCT}.app`);
const program = join(app, 'Contents/MacOS', PRODUCT);
const support = join(homedir(), 'Library/Application Support', DATA_NAME);
const hands = join(folder, 'hands');
const LIMITS = { encoding: 'utf8', killSignal: 'SIGKILL', timeout: 90_000 };
const run = (command, ...args) => execFileSync(command, args, LIMITS);
const works = (command, ...args) =>
  spawnSync(command, args, { ...LIMITS, stdio: 'ignore' }).status === 0;
const picture = (name) =>
  works('screencapture', '-x', join(folder, `${name}.png`));

async function until(seconds, probe) {
  const end = Date.now() + seconds * 1000;
  do {
    const value = probe();
    if (value) return value;
    await sleep(250);
  } while (Date.now() < end);
  return null;
}
const running = () =>
  run('/bin/ps', '-axww', '-o', 'pid=,args=')
    .split('\n')
    .map((line) => line.trim().match(/^(\d+) +(.*)$/u))
    .find((parts) => parts?.[2].startsWith(program))?.[1];

/** Waits for the words on the app's page. */
function shows(pid, words, seconds) {
  if (!works(hands, pid, 'wait', String(seconds), words))
    throw new Error(`The page does not show: ${words}`);
  console.log(`PASS the page shows ${words}`);
}

mkdirSync(folder);
run('swiftc', '-O', join(import.meta.dirname, 'hands.swift'), '-o', hands);
if (!works(hands, 'trusted')) throw new Error('This Mac lets nobody look');
for (const path of [app, support])
  if (existsSync(path)) throw new Error('The app was here before');
run('ditto', source, app);
run('spctl', '--assess', '--type', 'execute', app);

const { HOME, PATH, TMPDIR, USER } = process.env;
let pid;
try {
  execFileSync('open', [app], { ...LIMITS, env: { HOME, PATH, TMPDIR, USER } });
  pid = await until(30, running);
  if (!pid) throw new Error('The app did not start');
  shows(pid, '^Use without an account$', 60);
  shows(pid, '^Sign in$', 10);
  picture('1-first-page');
  if (!works(hands, pid, 'press', '^Start on this Mac$'))
    throw new Error('The first page has no way in without an account');
  shows(pid, '^Nothing planned today', 20);
  picture('2-home');
  process.kill(Number(pid), 'SIGTERM');
  if (!(await until(20, () => running() !== pid)))
    throw new Error('The app did not quit');
} catch (error) {
  // It shows a question of macOS too, if one is in the way.
  picture('failed');
  if (pid && running() === pid) process.kill(Number(pid), 'SIGKILL');
  throw error;
}
const { CFBundleShortVersionString: version } = readInfo(app);
console.log(`PASS version ${version} opens on a Mac that never had the app`);
