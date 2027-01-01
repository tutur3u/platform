#!/usr/bin/env node
// Proves once that an app's local dev server works:
//   node scripts/check-local-dev-server.mjs <app> <free port> [--script dev:cloudflare] [--path /]
// It starts the app's own package script on 127.0.0.1, loads one page, checks
// that a foreign host is refused, stops exactly the process group it started
// and checks that the port is closed. It gives up after 60 seconds.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { request } from 'node:http';
import { connect } from 'node:net';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TIME_LIMIT_MS = 60_000;
const STOP_LIMIT_MS = 5_000;
const FOREIGN_HOST = 'foreign.example';
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export function parseArguments(args) {
  const [app, portText, ...rest] = args;
  const port = Number(portText);
  if (!/^[a-z0-9][a-z0-9-]*$/u.test(app ?? ''))
    throw new Error('Name an app, for example: playground 7999');
  if (!Number.isInteger(port) || port < 1024 || port > 65_535)
    throw new Error('Name a free port between 1024 and 65535');
  const options = { app, port, script: null, path: '/' };
  while (rest.length > 0) {
    const name = rest.shift();
    const value = rest.shift();
    if (name === '--script' && value) options.script = value;
    else if (name === '--path' && value?.startsWith('/')) options.path = value;
    else throw new Error(`Unknown or incomplete option: ${name}`);
  }
  return options;
}

/** The package script to run: the named one, else `dev:app`, else `dev:cloudflare`. */
export function selectScript(scripts, requested) {
  const script =
    requested ??
    ['dev:app', 'dev:cloudflare'].find((name) => scripts?.[name] !== undefined);
  const command = script && scripts?.[script];
  if (!command) throw new Error('The app has no such dev script');
  if (!/\bvp dev\b/u.test(command) || !command.includes('--host 127.0.0.1'))
    throw new Error(`${script} must run "vp dev" on --host 127.0.0.1`);
  return script;
}

function isOpen(port, host = '127.0.0.1') {
  return new Promise((done) => {
    const socket = connect({ port, host });
    const finish = (open) => {
      socket.destroy();
      done(open);
    };
    socket.setTimeout(500, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

function get(port, requestPath, host, timeoutMs) {
  return new Promise((done, fail) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path: requestPath,
        headers: { host, accept: 'text/html' },
        signal: AbortSignal.timeout(Math.max(1, timeoutMs)),
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('error', fail);
        res.on('end', () =>
          done({
            status: res.statusCode ?? 0,
            location: res.headers.location,
            type: res.headers['content-type'] ?? '',
            body: Buffer.concat(chunks).toString('utf8'),
          })
        );
      }
    );
    req.once('error', fail);
    req.end();
  });
}

/** Loads one page, following redirects that stay on the dev server. */
async function loadPage(port, requestPath, remaining) {
  const host = `localhost:${port}`;
  let current = requestPath;
  for (let hop = 0; hop < 5; hop++) {
    const answer = await get(port, current, host, remaining());
    if (answer.status >= 300 && answer.status < 400 && answer.location) {
      const target = new URL(answer.location, `http://${host}${current}`);
      if (target.host !== host)
        return {
          kind: 'sign-in',
          detail: `${current} redirects to ${target.origin}${target.pathname}`,
        };
      current = `${target.pathname}${target.search}`;
      continue;
    }
    if (
      answer.status === 200 &&
      answer.type.includes('text/html') &&
      /<html\b/iu.test(answer.body)
    )
      return { kind: 'page', detail: `${current} answered 200 with a page` };
    throw new Error(
      `${current} answered ${answer.status} (${answer.type}), not a page`
    );
  }
  throw new Error('Too many redirects');
}

function groupAlive(pid) {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

/** Stops the process group this script started; `pid` leads it. */
async function stop(pid) {
  for (const signal of ['SIGTERM', 'SIGKILL']) {
    if (!groupAlive(pid)) return;
    try {
      process.kill(-pid, signal);
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
    const until = Date.now() + STOP_LIMIT_MS;
    while (groupAlive(pid) && Date.now() < until) await sleep(100);
  }
  if (groupAlive(pid)) throw new Error(`Process group ${pid} is still running`);
}

export async function checkDevServer({
  command,
  args,
  cwd,
  port,
  path: requestPath = '/',
  timeLimitMs = TIME_LIMIT_MS,
  log = console.log,
}) {
  if (await isOpen(port)) throw new Error(`Port ${port} is already in use`);
  // The whole run, including the stop, ends within the limit.
  const deadline = Date.now() + timeLimitMs - 2 * STOP_LIMIT_MS;
  const remaining = () => deadline - Date.now();
  const env = { ...process.env, PORT: String(port) };
  // `vp dev` chooses its own mode, as in a developer's shell.
  for (const name of ['CI', 'NODE_ENV']) delete env[name];
  let output = '';
  const child = spawn(command, args, {
    cwd,
    env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let ended = null;
  child.once('error', (error) => (ended = error.message));
  child.once('exit', (code, signal) => (ended ??= `exit ${code ?? signal}`));
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (chunk) => (output = (output + chunk).slice(-8_000)));
  const { pid } = child;
  if (!pid) {
    await sleep(0);
    throw new Error(`The dev server did not start: ${ended}`);
  }
  log(`Started process ${pid} on 127.0.0.1:${port}`);
  const interrupt = () => {
    stop(pid).finally(() => process.exit(130));
  };
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);

  let result;
  let failure = null;
  try {
    while (!(await isOpen(port))) {
      if (ended) throw new Error(`The dev server stopped early: ${ended}`);
      if (remaining() <= 0) throw new Error('The dev server did not answer');
      await sleep(250);
    }
    result = await loadPage(port, requestPath, remaining);
    log(
      result.kind === 'page'
        ? `Page: ${result.detail}`
        : `Page NOT loaded, sign-in needed: ${result.detail}`
    );
    const foreign = await get(port, requestPath, FOREIGN_HOST, remaining());
    if (![403, 404, 421].includes(foreign.status))
      throw new Error(
        `Host ${FOREIGN_HOST} got ${foreign.status}, not refused`
      );
    log(`Host ${FOREIGN_HOST}: refused with ${foreign.status}`);
    const outside = Object.values(networkInterfaces())
      .flat()
      .filter((entry) => entry && !entry.internal && entry.family === 'IPv4');
    for (const { address } of outside)
      if (await isOpen(port, address))
        throw new Error('The dev server also listens on a network address');
    log('Network addresses: closed');
  } catch (error) {
    failure = error;
  } finally {
    await stop(pid);
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
  if (await isOpen(port))
    throw new Error(`Port ${port} is still open after stopping ${pid}`);
  log(`Stopped process ${pid}; port ${port} is closed`);
  if (failure)
    throw new Error(`${failure.message}\n--- last output ---\n${output}`);
  return result;
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  const cwd = path.join(ROOT, 'apps', options.app);
  const manifest = path.join(cwd, 'package.json');
  if (!existsSync(manifest)) throw new Error(`No app named ${options.app}`);
  const { scripts } = JSON.parse(readFileSync(manifest, 'utf8'));
  const script = selectScript(scripts, options.script);
  console.log(`${options.app}: bun run ${script}`);
  const result = await checkDevServer({
    command: 'bun',
    args: ['run', script],
    cwd,
    port: options.port,
    path: options.path,
  });
  console.log(
    result.kind === 'page'
      ? 'PASS'
      : 'PASS for start and hosts only: the page needs a signed-in session'
  );
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main().catch((error) => {
    console.error(`FAIL: ${error.message}`);
    process.exitCode = 1;
  });
