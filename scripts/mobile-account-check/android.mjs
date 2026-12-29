/** Uses the app on the emulator as two people would, one after the other. */
import { execFileSync, spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { byId, Screen } from '../mobile-upgrade/ui.mjs';
import { shows } from './judge.mjs';
import { PEOPLE, PORT } from './stand-in.mjs';

const APP = 'com.tuturuuu.app.mobile.dev';
const VIDEO = '/data/local/tmp/account-check.mp4';

export function android({ build, evidence }) {
  const adb = (args, { timeout = 60_000, encoding = 'utf8' } = {}) =>
    execFileSync('adb', args, {
      encoding: encoding === 'buffer' ? null : encoding,
      maxBuffer: 256 * 1024 ** 2,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout,
    });
  const shell = (command, options) => adb(['shell', command], options);
  const device = {
    shell,
    screenshot: () => adb(['exec-out', 'screencap -p'], { encoding: 'buffer' }),
  };
  const screen = new Screen({ device, app: APP, evidence });

  const start = () => {
    const output = shell(
      `am start -W -n $(cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER ${APP} | tail -1)`,
      { timeout: 120_000 }
    );
    if (/Error/u.test(output)) throw new Error(output);
  };

  async function record(file) {
    // Three minutes is the longest recording the tool makes.
    const recorder = spawn('adb', [
      'shell',
      `screenrecord --bit-rate 12000000 ${VIDEO}`,
    ]);
    const ended = new Promise((resolve) => {
      recorder.once('exit', resolve);
    });
    await sleep(1500);
    if (recorder.exitCode !== null)
      throw new Error('The screen recording did not start');
    return async () => {
      shell('pkill -INT screenrecord || true');
      await ended;
      await sleep(1000);
      adb(['pull', VIDEO, file], { timeout: 120_000 });
      shell(`rm ${VIDEO}`);
    };
  }

  async function use(step) {
    const readings = {};
    const readUntilSettled = async (phase) => {
      const seen = [];
      readings[phase] = seen;
      const limit = Date.now() + 90_000;
      let settled = 0;
      while (Date.now() < (settled || limit)) {
        const nodes = screen.read();
        if (nodes.length === 0) continue;
        const text = nodes.map(({ label }) => label).join('\n');
        seen.push({ at: Date.now(), text });
        const list = Object.values(PEOPLE).some(({ word }) =>
          text.includes(`${word} plan`)
        );
        if (list && !settled) settled = Date.now() + 5000;
      }
      screen.save(phase);
      if (!settled) throw new Error(`No list appeared (${phase})`);
    };
    const signIn = async ({ email }) => {
      for (const [id, text] of [
        ['emailField', email],
        ['passwordField', 'not-a-real-password'],
      ]) {
        await screen.tap(id, byId(id), { seconds: 90, scroll: true });
        shell(`input text ${text}`);
      }
      const button = await screen.find('signInButton', byId('signInButton'), {
        scroll: true,
      });
      shell(`input tap ${button.x} ${button.y}`);
    };

    try {
      await step('first');
      start();
      await signIn(PEOPLE.first);
      await readUntilSettled('first');
      for (const id of ['openAccount', 'signOutItem', 'confirmSignOut'])
        await screen.tap(id, byId(id));
      await screen.find('emailField', byId('emailField'));
      await step('second');
      await signIn(PEOPLE.second);
      await readUntilSettled('second');
      shell(`am force-stop ${APP}`);
      if (shell(`pidof ${APP} || true`).trim())
        throw new Error('The app did not stop');
      start();
      await readUntilSettled('restart');
      await step('done');
    } catch (error) {
      screen.save('failure');
      throw error;
    } finally {
      await step('readings', JSON.stringify(readings));
    }
  }

  return {
    async prepare() {
      const apks = readdirSync(build)
        .filter((name) => name.endsWith('.apk'))
        .map((name) => path.join(build, name));
      adb(['install-multiple', '-r', ...apks], { timeout: 300_000 });
      shell(`pm clear ${APP}`);
      // The emulator is offline; this is its only way out.
      adb(['reverse', `tcp:${PORT}`, `tcp:${PORT}`]);
    },
    record,
    use,
    log: () => adb(['logcat', '-d', '-t', '400']),
  };
}

/** For the log: which people a text names. */
export const named = (text) =>
  Object.values(PEOPLE)
    .filter((person) => shows(text, person))
    .map(({ word }) => word)
    .join('+') || '-';
