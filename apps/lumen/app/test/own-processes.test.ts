import { afterEach, expect, test } from 'bun:test';
import { temporaryHome } from './helpers';
import { naming, recorded, recordFrom, signalOwn } from './own-processes';
import { until } from './start-helpers';

const unix = test.skipIf(process.platform === 'win32');
const children: Bun.Subprocess[] = [];
const cleanups: (() => void)[] = [];
afterEach(async () => {
  for (const child of children.splice(0)) { child.kill('SIGKILL'); await child.exited; }
  for (const cleanup of cleanups.splice(0)) cleanup();
});
function start(...command: string[]) {
  const child = Bun.spawn(command, { stdio: ['ignore', 'ignore', 'ignore'] });
  children.push(child);
  return child;
}
function folder() {
  const { home, cleanup } = temporaryHome();
  cleanups.push(cleanup);
  return home;
}

unix('ends what a hanging run started, also when its parent ended first, and nothing else', async () => {
  const stranger = start('sleep', '300');
  // The middle shell ends after a second and leaves its child behind. The runner ignores a polite request to end.
  const home = folder();
  const run = start('bash', '-c', `trap '' TERM; bash -c 'sleep 301 & sleep 1; true' & sleep 302 & while :; do sleep 0.2; done`, home);
  const own = recordFrom(run, home);
  const commands = () => own.look().map(({ command }) => command);
  expect(await until(() => commands().includes('sleep 301') && commands().includes('sleep 302'), 10_000)).toBe(true);
  expect(await until(() => !commands().some((command) => command.startsWith('bash -c sleep 301')), 10_000)).toBe(true);

  const ended = (await own.end()).map(({ command }) => command);
  expect(ended).toEqual(expect.arrayContaining(['sleep 301', 'sleep 302']));
  expect(own.look()).toEqual([]);
  expect(await run.exited).not.toBe(0);
  expect(stranger.exitCode).toBeNull();
  expect(recorded(stranger.pid).pid).toBe(stranger.pid);
}, 60_000);

unix('something left that was not recorded is named, and not ended', async () => {
  const home = folder();
  const run = start('bash', '-c', 'sleep 300; true', home);
  // It names the folder of the run, but the run did not start it.
  const stranger = start('bash', '-c', 'sleep 300; true', home, 'stranger');
  const own = recordFrom(run, home);
  await expect(own.end()).rejects.toThrow(`${stranger.pid} bash -c sleep 300; true ${home} stranger`);
  expect(await run.exited).not.toBe(0);
  expect(stranger.exitCode).toBeNull();
  expect(recorded(stranger.pid).pid).toBe(stranger.pid);
}, 60_000);

unix('a number that now belongs to another process gets no signal', async () => {
  const other = start('sleep', '300');
  const own = recorded(other.pid);
  signalOwn({ ...own, start: 'Mon Jan 1 00:00:00 2001' }, 'SIGKILL');
  await Bun.sleep(300);
  expect(other.exitCode).toBeNull();
  expect(other.signalCode).toBeNull();
  signalOwn(own, 'SIGKILL');
  await other.exited;
  expect(other.signalCode).toBe('SIGKILL');
});

unix('an empty or missing value ends the test and signals nothing', () => {
  const gone = Bun.spawnSync(['true']).pid;
  for (const pid of [undefined, Number.NaN, 0, -1, 1, process.pid, gone]) expect(() => recorded(pid)).toThrow('Not a recorded process');
  for (const own of [{ pid: 0, start: 'Mon Jan 1 00:00:00 2001' }, { pid: process.ppid, start: '' }]) {
    expect(() => signalOwn({ ...own, command: '' }, 'SIGKILL')).toThrow('Not a recorded process');
  }
  for (const text of ['', '/', '/tmp', 'lumen-test-']) expect(() => naming(text)).toThrow('Not the folder of a test');
  expect(() => recordFrom({ pid: process.ppid }, '/tmp/lumen-test-x')).toThrow('is not a child of this test');
});
