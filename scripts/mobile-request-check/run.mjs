#!/usr/bin/env node
/**
 * Starts the request check app on the running emulator or on a simulator and
 * fails unless every account got its own answer and none stayed on the phone.
 *
 *   run.mjs android <folder with APKs>
 *   run.mjs ios <app>
 *
 * It fails without the app's protection as well. Only the line "Fails as
 * expected" shows that such a run failed for the right reasons.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { removedProtection } from './remove-protection.mjs';
import { judge, PORT, startStandIn, textsOf } from './stand-in.mjs';
import { conclude } from './verdict.mjs';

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
    /** Puts `text` where React Native's client would keep its answers. */
    plant(text) {
      const folder = `/data/user/0/${APP}/cache/http-cache`;
      const file = `${folder}/request-check-planted`;
      shell(`mkdir -p ${folder} && printf %s ${text} > ${file}`);
      return {
        file,
        // The folder goes too, unless the app keeps something in it.
        remove: () =>
          shell(`rm ${file} && (rmdir ${folder} 2> /dev/null || true)`),
      };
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

/** Shows the result here and on the page of the run. */
function show(summary) {
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
}

const commit = process.env.GITHUB_SHA ?? 'unknown';
const sources = new URL('../../apps/mobile-react-native/', import.meta.url);
const phone = platform === 'android' ? android() : ios();

/** Runs the app once against the stand-in server and judges what happened. */
async function check(server) {
  await phone.start();
  const waiting = new AbortController();
  const report = await Promise.race([
    server.report,
    sleep(180_000, { problem: 'The app sent no report' }, waiting),
  ]);
  waiting.abort();

  const { protectedTexts, controlText } = textsOf(server.log);
  // Both systems write their cache a little later than they answer. Once the
  // control answer is on disk, the others would be there as well. A protected
  // Android app never stores it, so there the search takes the whole minute.
  for (let left = 30; left > 0 && !report.problem && controlText; left -= 1) {
    if (phone.find(controlText).length > 0) break;
    await sleep(2000);
  }
  if (!report.problem) await sleep(5000);
  await phone.stop();
  const text = `planted-${randomBytes(12).toString('hex')}`;
  const plant = phone.plant?.(text);
  let planted;
  let found;
  try {
    planted = plant && { file: plant.file, found: phone.find(text) };
    found = Object.fromEntries(
      [...protectedTexts, controlText]
        .filter(Boolean)
        .map((answer) => [answer, phone.find(answer)])
    );
  } finally {
    plant?.remove();
  }
  const seen = { log: server.log, report, found, planted };
  console.log(JSON.stringify(seen, null, 2));
  return judge({ platform, ...seen });
}

let result;
try {
  const removed = removedProtection((file) =>
    readFileSync(new URL(file, sources), 'utf8')
  );
  const server = await startStandIn();
  try {
    result = conclude({
      platform,
      commit,
      removed,
      judged: await check(server),
    });
  } finally {
    await server.stop();
  }
} catch (error) {
  show(
    `### Request check on ${platform}: did not finish\n\n- Commit: ${commit}\n- It proves nothing.\n`
  );
  throw error;
}

show(result.summary);
if (result.failed) {
  try {
    console.log(phone.log().slice(-20_000));
  } catch {
    console.log('No device log.');
  }
  process.exitCode = 1;
}
