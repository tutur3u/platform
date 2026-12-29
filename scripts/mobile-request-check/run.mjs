#!/usr/bin/env node
/**
 * Starts the request check app on the running emulator or on a simulator and
 * fails unless every account got its own answer and none stayed on the phone.
 *
 *   run.mjs android <folder with APKs>
 *   run.mjs ios <app>
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { judge, PORT, startStandIn, textsOf } from './stand-in.mjs';

const APP = 'com.tuturuuu.app.mobile.dev';
const [platform, build] = process.argv.slice(2);

const run = (command, args, timeout = 60_000) =>
  execFileSync(command, args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 ** 2,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout,
  });

/** Lists the files below `folders` that contain `text`. */
const grep = (text, folders) => `grep -rlF -- ${text} ${folders} || true`;
const lines = (output) => output.split('\n').filter(Boolean);

function android() {
  const adb = (args, timeout) => run('adb', args, timeout);
  const shell = (command, timeout) => adb(['shell', command], timeout);
  return {
    async start() {
      const apks = readdirSync(build)
        .filter((name) => name.endsWith('.apk'))
        .map((name) => path.join(build, name));
      adb(['install-multiple', ...apks], 300_000);
      // The emulator is offline; this is its only way out.
      adb(['reverse', `tcp:${PORT}`, `tcp:${PORT}`]);
      const started = shell(
        `am start -W -n $(cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER ${APP} | tail -1)`,
        120_000
      );
      if (/Error/u.test(started)) throw new Error(started);
    },
    async stop() {
      shell(`am force-stop ${APP}; sync`);
    },
    find(text) {
      // Fails without root, which would look like an empty folder.
      shell(`ls /data/user/0/${APP}/cache`);
      return lines(
        shell(grep(text, `/data/user/0/${APP} /data/user_de/0/${APP}`))
      );
    },
    log: () => adb(['logcat', '-d', '-t', '400']),
  };
}

function ios() {
  const simctl = (args, timeout) => run('xcrun', ['simctl', ...args], timeout);
  const { devices } = JSON.parse(
    simctl(['list', 'devices', 'available', '--json'])
  );
  const version = (runtime) =>
    Number(/\.iOS-(\d+)-(\d+)/u.exec(runtime)?.slice(1).join('.') ?? 0);
  const [phone] = Object.entries(devices)
    .filter(([runtime]) => version(runtime) > 0)
    .sort(([first], [second]) => version(second) - version(first))
    .flatMap(([, list]) => list)
    .filter(({ name }) => name.startsWith('iPhone'));
  if (!phone) throw new Error('This machine has no iPhone simulator.');
  console.log(`Simulator: ${phone.name} (${phone.udid})`);
  return {
    async start() {
      simctl(['bootstatus', phone.udid, '-b'], 600_000);
      // A simulator that has just started can get stuck on its first install.
      const install = () => simctl(['install', phone.udid, build], 300_000);
      try {
        install();
      } catch (error) {
        console.log(`Install again: ${error.message}`);
        install();
      }
      simctl(['launch', phone.udid, APP], 300_000);
    },
    async stop() {
      simctl(['terminate', phone.udid, APP]);
    },
    find(text) {
      const folder = simctl([
        'get_app_container',
        phone.udid,
        APP,
        'data',
      ]).trim();
      return lines(run('bash', ['-c', grep(text, `'${folder}'`)]));
    },
    log: () =>
      simctl(
        [
          'spawn',
          phone.udid,
          'log',
          'show',
          '--last',
          '5m',
          '--style',
          'compact',
          '--predicate',
          'subsystem == "com.facebook.react.log"',
        ],
        120_000
      ),
  };
}

if (!['android', 'ios'].includes(platform) || !build)
  throw new Error('Expected android or ios, and the app.');

const phone = platform === 'android' ? android() : ios();
const server = await startStandIn();
let result;
try {
  await phone.start();
  const waiting = new AbortController();
  const report = await Promise.race([
    server.report,
    sleep(180_000, { problem: 'The app sent no report' }, waiting),
  ]);
  waiting.abort();

  const { protectedTexts, controlText } = textsOf(server.log);
  // Both systems write their cache a little later than they answer. Once the
  // control answer is on disk, the others would be there as well.
  for (let left = 30; left > 0 && !report.problem && controlText; left -= 1) {
    if (phone.find(controlText).length > 0) break;
    await sleep(2000);
  }
  if (!report.problem) await sleep(5000);
  await phone.stop();
  const found = Object.fromEntries(
    [...protectedTexts, controlText]
      .filter(Boolean)
      .map((text) => [text, phone.find(text)])
  );
  console.log(JSON.stringify({ log: server.log, report, found }, null, 2));
  result = judge({ log: server.log, report, found });
} finally {
  await server.stop();
}

const { problems, unproven } = result;
const failed = problems.length + unproven.length > 0;
const summary = [
  `### Request check on ${platform}: ${failed ? 'failed' : 'passed'}`,
  '',
  ...problems.map((text) => `- Wrong: ${text}`),
  ...unproven.map((text) => `- Proves nothing: ${text}`),
  ...(failed
    ? []
    : [
        '- Each account got its own answer from the server.',
        '- No answer stayed on the phone, and the redirect was refused.',
        '- The unprotected request got the other account’s answer, as expected.',
      ]),
  '',
].join('\n');
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
if (failed) {
  try {
    console.log(phone.log().slice(-20_000));
  } catch {
    console.log('No device log.');
  }
  process.exitCode = 1;
}
