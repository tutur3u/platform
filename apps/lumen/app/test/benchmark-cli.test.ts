import { afterAll, expect, test } from 'bun:test';
import { chmodSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PRICE_DAY } from './benchmark-sample';
import { canaryKey, temporaryHome } from './helpers';

const { home, cleanup } = temporaryHome();
afterAll(cleanup);
const key = canaryKey(['sk-', 'proj-']);
const keyFile = join(home, 'key');
writeFileSync(keyFile, key);
chmodSync(keyFile, 0o644);
const clock = join(home, 'clock.ts');
writeFileSync(clock, PRICE_DAY);

/** Only commands that are refused before anything is asked or written: the real folder of the runner is never used here. */
async function refused(args: string[], env: Record<string, string> = {}) {
  const run = Bun.spawn([process.execPath, '--preload', clock, resolve(import.meta.dir, '../tools/benchmark/cli.ts'), ...args], { env: { ...process.env, ...env }, stdout: 'pipe', stderr: 'pipe' });
  const [out, error, code] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited]);
  expect(out + error).not.toContain(key);
  expect(code).toBe(1);
  return error;
}
/** No proxy, whatever the computer running the tests has set. */
const DIRECT = { HTTPS_PROXY: '', https_proxy: '', HTTP_PROXY: '', http_proxy: '', ALL_PROXY: '', all_proxy: '' };
const paid = ['run', 'paid', '--model', 'gpt-6-luna', '--language', 'en', '--key-file', keyFile];
const open = ['run', 'open', '--model', 'sample', '--name', 'Sample', '--language', 'en'];

test.each([
  ['a model without a price', ['run', 'paid', '--model', 'gpt-other', '--language', 'en', '--key-file', keyFile], {}, 'No price is known'],
  ['a proxy that could see the key', paid, { HTTPS_PROXY: 'http://127.0.0.1:9' }, 'HTTPS_PROXY is set'],
  ['switched off certificate checks', paid, { ...DIRECT, NODE_TLS_REJECT_UNAUTHORIZED: '0' }, 'NODE_TLS_REJECT_UNAUTHORIZED is set'],
  ['a proxy that could see a private question on its way to a model on this computer', open, { HTTP_PROXY: 'http://127.0.0.1:9' }, 'HTTP_PROXY is set'],
  ...['NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_USE_SYSTEM_CA'].map((name) => [`another authority for certificates (${name})`, paid, { ...DIRECT, [name]: '1' }, `${name} is set`] as const),
  ...['BUN_OPTIONS', 'NODE_OPTIONS'].map((name) => [`options that could add one (${name})`, paid, { ...DIRECT, [name]: '--use-system-ca' }, `${name} is set`] as const),
  ['a file instead of a skill', [...paid, '--skill', '../../../README', '--skill-version', '1'], {}, 'It is not a path'],
  ['a skill that is not there', [...paid, '--skill', 'not-there', '--skill-version', '1'], {}, 'There is no usable skill'],
  ['a server on another computer', [...open, '--url', 'http://192.168.1.4:1234/v1'], {}, 'must be on this computer'],
  ['a note that could not be published', [...paid, '--notes', 'See /Users/someone/x'], {}, 'could never be published'],
  ['a missing language', ['run', 'paid', '--model', 'gpt-6-luna'], {}, '--language must be'],
  ['a budget without a limit', ['budget', 'open', '--spent', '0'], {}, '--limit must be'],
  ['a limit of nothing', ['budget', 'open', '--spent', '0', '--limit', '0'], {}, 'must be above zero'],
  ['a budget without what was spent', ['budget', 'open', '--limit', '10'], {}, '--spent must be'],
  ['a test that is not there', ['show', '../../etc/passwd'], {}, 'not the id of a test'],
  ['an unknown command', ['delete', 'x'], {}, 'Unknown command'],
] as const)('the command line refuses %s', async (_, args, env, message) => {
  expect(await refused([...args], env)).toContain(message);
});

test('the command line explains itself', async () => {
  const run = Bun.spawnSync([process.execPath, resolve(import.meta.dir, '../tools/benchmark/cli.ts'), '--help']);
  expect(run.exitCode).toBe(0);
  expect(run.stdout.toString()).toContain('budget open');
});
