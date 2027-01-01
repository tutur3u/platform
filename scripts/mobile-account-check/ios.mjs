/** Runs one of the UI tests on a simulator and records its screen. */
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const APP = 'com.tuturuuu.app.mobile.dev';
const CRASHES = path.join(homedir(), 'Library/Logs/DiagnosticReports');

/**
 * The longest work for one report of the UI test, which waits for the answer
 * and gives up after `timeoutInterval` in AccountCheckTests.swift.
 */
export const REPORT_MS = 120_000;

export function ios({
  build,
  tests = 'AccountCheckTests/AccountCheckTests/testTwoPeople',
  family = 'iPhone',
}) {
  const simctl = (args, timeout = 60_000) =>
    execFileSync('xcrun', ['simctl', ...args], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 ** 2,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout,
      killSignal: 'SIGKILL',
    });
  const { devices } = JSON.parse(
    simctl(['list', 'devices', 'available', '--json'])
  );
  const version = (runtime) =>
    Number(/\.iOS-(\d+)-(\d+)/u.exec(runtime)?.slice(1).join('.') ?? 0);
  const [phone] = Object.entries(devices)
    .filter(([runtime]) => version(runtime) > 0)
    .sort(([first], [second]) => version(second) - version(first))
    .flatMap(([, list]) => list)
    .filter(({ name }) => name.startsWith(family));
  if (!phone) throw new Error(`This machine has no ${family} simulator.`);
  const specs = readdirSync(build).filter((name) =>
    name.endsWith('.xctestrun')
  );
  if (specs.length !== 1) throw new Error('Expected one test plan.');
  console.log(`Simulator: ${phone.name} (${phone.udid})`);
  const products = path.join(build, 'Release-iphonesimulator');
  const apps = readdirSync(products).filter(
    (name) => name.endsWith('.app') && !name.endsWith('-Runner.app')
  );
  if (apps.length !== 1) throw new Error('Expected one app.');
  /** A simulator that has just started can get stuck on a first command. */
  const twice = (what, args, timeout) => {
    try {
      simctl(args, timeout);
    } catch (error) {
      console.log(`${what} again: ${error.message}`);
      simctl(args, timeout);
    }
  };
  const appearance = (mode, timeout) =>
    twice('Appearance', ['ui', phone.udid, 'appearance', mode], timeout);
  let output = '';

  return {
    async prepare() {
      simctl(['bootstatus', phone.udid, '-b'], 600_000);
      try {
        simctl(['uninstall', phone.udid, APP], 300_000);
      } catch {
        // Not installed yet. A session that stayed would hide the sign-in
        // screen, and the test would stop there.
      }
      simctl(['keychain', phone.udid, 'reset'], 300_000);
      twice(
        'Install',
        ['install', phone.udid, path.join(products, apps[0])],
        300_000
      );
      appearance('light', 300_000);
    },
    picture: (file) =>
      simctl(['io', phone.udid, 'screenshot', '--type=png', file]),
    /** While the UI test waits, so both tries fit in one report. */
    appearance: (mode) => appearance(mode, REPORT_MS / 2),
    /** Copies what macOS wrote about crashes of the app since then. */
    crashes(since, file) {
      const name = path.basename(apps[0], '.app');
      const reports = readdirSync(CRASHES)
        .filter((report) => report.startsWith(name) && report.endsWith('.ips'))
        .map((report) => path.join(CRASHES, report))
        .filter((report) => statSync(report).mtimeMs >= since);
      for (const [index, report] of reports.entries())
        copyFileSync(report, `${file}-crash-${index + 1}.ips`);
      return reports.length;
    },
    stop: () => simctl(['shutdown', phone.udid], 120_000),
    async record(file) {
      const recorder = spawn('xcrun', [
        'simctl',
        'io',
        phone.udid,
        'recordVideo',
        '--codec=h264',
        '--force',
        file,
      ]);
      const ended = new Promise((resolve) => {
        recorder.once('exit', resolve);
      });
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          recorder.kill('SIGKILL');
          reject(new Error('The screen recording did not start'));
        }, REPORT_MS);
        const read = (part) => {
          if (!String(part).includes('Recording started')) return;
          clearTimeout(timer);
          resolve();
        };
        recorder.stdout.on('data', read);
        recorder.stderr.on('data', read);
      });
      return async () => {
        recorder.kill('SIGINT');
        await ended;
      };
    },
    async use() {
      const test = spawn('xcodebuild', [
        'test-without-building',
        '-xctestrun',
        path.join(build, specs[0]),
        '-destination',
        `platform=iOS Simulator,id=${phone.udid}`,
        `-only-testing:${tests}`,
        '-parallel-testing-enabled',
        'NO',
        '-collect-test-diagnostics',
        'never',
      ]);
      output = '';
      for (const stream of [test.stdout, test.stderr])
        stream.on('data', (part) => {
          output += part;
        });
      const timer = setTimeout(() => test.kill('SIGKILL'), 20 * 60_000);
      const code = await new Promise((resolve) => {
        test.once('exit', resolve);
      });
      clearTimeout(timer);
      if (code !== 0) throw new Error(`The UI test ended with ${code}`);
    },
    log: () =>
      output
        .split('\n')
        .filter((line) => !line.includes('Find the Target Application'))
        .join('\n'),
  };
}
