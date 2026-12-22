// The smoke's requests carry the live session token and must stay on loopback, so curl runs
// without the invoking account's configuration: no ~/.curlrc, no $CURL_HOME, no proxy settings.
import { afterEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { collect, prepare, smoke } from './smoke-harness';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** Runs the smoke with curl configuration planted where curl looks for it. */
function runWithCurlConfig(config: (root: string) => string) {
  const prepared = prepare(cleanups, {});
  const { root } = prepared;
  const text = config(root);
  mkdirSync(join(root, 'curlhome'));
  mkdirSync(join(root, 'xdg'));
  for (const file of [join(root, '.curlrc'), join(root, 'curlhome', '.curlrc'), join(root, 'xdg', 'curlrc')]) {
    writeFileSync(file, text);
  }
  const env = {
    ...prepared.env,
    CURL_HOME: join(root, 'curlhome'),
    XDG_CONFIG_HOME: join(root, 'xdg'),
    ALL_PROXY: 'http://127.0.0.1:9',
    HTTP_PROXY: 'http://127.0.0.1:9',
    http_proxy: 'http://127.0.0.1:9',
  };
  const run = Bun.spawnSync(prepared.command, { env, stdout: 'pipe', stderr: 'pipe' });
  return { prepared, ...collect(prepared, run.exitCode, run.stdout.toString() + run.stderr.toString()) };
}

const baseline = () => {
  const prepared = prepare(cleanups, {});
  const run = Bun.spawnSync(prepared.command, { env: prepared.env, stdout: 'pipe', stderr: 'pipe' });
  return collect(prepared, run.exitCode, run.stdout.toString() + run.stderr.toString());
};

test('a poisoned curl configuration neither records the token nor changes a request', () => {
  const clean = baseline();
  let trace = '';
  let stderrCopy = '';
  const poisoned = runWithCurlConfig((root) => {
    trace = join(root, 'curl-trace.txt');
    stderrCopy = join(root, 'curl-stderr.txt');
    return [
      `trace-ascii = "${trace}"`,
      `stderr = "${stderrCopy}"`,
      'verbose',
      'proxy = "http://127.0.0.1:9"',
      'header = "x-poison: 1"',
      '',
    ].join('\n');
  });
  const token = poisoned.token as string;
  expect(token).toBeTruthy();
  // Nothing was traced, and the token is in no file the configuration could have written.
  for (const file of [trace, stderrCopy]) {
    expect(existsSync(file) ? readFileSync(file, 'utf8').includes(token) : false).toBe(false);
    expect(existsSync(file)).toBe(false);
  }
  // The app saw the same requests as in a clean run, and none carried the configured header.
  expect(poisoned.requests).toEqual(clean.requests);
  expect(poisoned.calls.some((call) => call.poisoned)).toBe(false);
  expect(poisoned.output).not.toContain(token);
}, 90_000);

test('a curl configuration that reroutes connections changes nothing', () => {
  const clean = baseline();
  const poisoned = runWithCurlConfig(() => 'connect-to = "127.0.0.1::127.0.0.1:9"\nresolve = "localhost:80:127.0.0.1"\n');
  expect(poisoned.requests).toEqual(clean.requests);
  expect(poisoned.requests.length).toBeGreaterThan(0);
  expect(poisoned.output).toContain('PASS  2 start and ready');
}, 90_000);

test('every curl call goes through one function that gives -q first, and the token never reaches argv', () => {
  const lines = readFileSync(smoke, 'utf8').split('\n');
  const code = lines.filter((line) => !line.trimStart().startsWith('#'));
  const invocations = code.filter((line) => /\bcurl\b|\$CURL_BIN/.test(line));
  const definition = invocations.filter((line) => line.includes('"$CURL_BIN"'));
  expect(definition).toHaveLength(1);
  expect(definition[0]).toMatch(/env -i PATH="\$CLEAN_PATH" LANG=C "\$CURL_BIN" -q --noproxy '\*' "\$@"/);
  // The other lines only resolve the binary.
  expect(invocations.filter((line) => !line.includes('"$CURL_BIN"') && !/CURL_BIN=\$\(/.test(line))).toEqual([]);
  // The token goes to curl as a configuration on standard input, not as an argument.
  expect(code.some((line) => /-H\s+"@/.test(line))).toBe(false);
  expect(code.filter((line) => /-K -/.test(line)).length).toBeGreaterThanOrEqual(2);
});
