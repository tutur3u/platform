import { checkout, cliEntry } from '../src/cli-instance';

/** How long a start may take. It is over in seconds, but one of GitHub's Macs once needed more than twenty. One that never comes is still an error. */
export const START = 60_000;
export const cli = (home: string) => Bun.spawn([process.execPath, cliEntry, 'start', '--port', '0', '--no-open'], {
  cwd: checkout, env: { ...process.env, LUMEN_HOME: home, LUMEN_KEYCHAIN: 'off' }, stdio: ['ignore', 'ignore', 'pipe'],
});
export async function until(check: () => unknown, ms: number) {
  const deadline = performance.now() + ms;
  while (!check() && performance.now() < deadline) await Bun.sleep(5);
  return Boolean(check());
}
export async function end(child: ReturnType<typeof cli>) {
  if (child.exitCode === null) child.kill('SIGKILL');
  await child.exited;
}
