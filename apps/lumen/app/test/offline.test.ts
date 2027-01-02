// Lumen started offline: nothing goes to another computer, by any way, and the same tries without the switch arrive.
import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { canSwitch, closedFetch, isOffline, offlineIn, staysOnComputer } from '../src/net/offline';
import { checkout, cliEntry, readInstance } from '../src/cli-instance';
import { readApart } from '../src/data/text-extract';
import { tokenPath } from '../src/paths';
import { serviceOrigin, serviceURL } from './service-endpoint';
import { temporaryHome } from './helpers';
import { cli, end, START, until } from './start-helpers';

test('only a missing variable or 0 leaves it off', () => {
  expect([undefined, '0'].map(offlineIn)).toEqual([false, false]);
  expect(['1', '', 'false', 'off', 'no', ' 0', '00', 'true'].map(offlineIn)).toEqual(Array(8).fill(true));
  // What the rest of the tests go by.
  expect(isOffline()).toBe(false);
});

test('only this computer counts as here', () => {
  for (const address of ['http://127.0.0.1:11434/api/chat', 'http://127.1.2.3/', 'https://localhost:1/', 'http://[::1]:80/', 'ws://127.0.0.1:1/', 'http://2130706433/', 'data:text/plain,a', 'blob:http://a/1', 'file:///tmp/a',
    'http://127.0.0.1:1234/api/v1/models/download/status/1', 'http://127.0.0.1:11434/api/show']) expect([address, staysOnComputer(address)]).toEqual([address, true]);
  for (const address of ['https://example.com/', 'http://192.168.1.20:11434/', 'http://10.0.0.1/', 'http://0.0.0.0/', 'http://studio.local/', 'http://a.localhost/', 'http://localhost.example.com/', 'http://127.0.0.1.example.com/',
    'http://127.0.0.1@example.com/', 'http://[fd00::1]/', 'http://[::ffff:127.0.0.1]/', 'http://localhost./', 'ftp://127.0.0.1/', 's3://127.0.0.1/a', 'wss://example.com/',
    'http://127.0.0.1:11434/api/pull', 'http://127.0.0.1:11434/api/push', 'http://127.0.0.1:11434/api/create', 'http://127.0.0.1:11434/api/web_search', 'http://127.0.0.1:1234/api/v1/models/download']) expect([address, staysOnComputer(address)]).toEqual([address, false]);
});

test('what is let through is the address that was checked, and never led elsewhere', async () => {
  const sent: [string, RequestInit | undefined][] = [];
  const send = closedFetch(async (input, init) => { sent.push([input instanceof Request ? input.url : String(input), init]); return new Response('ok'); });
  let asked = 0;
  // An address that says something else the second time.
  const shifty = { toString: () => (asked += 1) === 1 ? 'http://127.0.0.1/a' : 'http://example.com/' } as unknown as URL;
  await send(shifty);
  await send(new Request('http://127.0.0.1/b'));
  await send('http://127.0.0.1/c', { redirect: 'manual' });
  expect(sent.map(([address, init]) => [address, init?.redirect])).toEqual([['http://127.0.0.1/a', 'error'], ['http://127.0.0.1/b', 'error'], ['http://127.0.0.1/c', 'manual']]);
  for (const init of [{ proxy: 'http://example.com' }, { unix: '/tmp/a.sock' }]) await expect(send('http://127.0.0.1/', init as RequestInit)).rejects.toMatchObject({ code: 'offline_on' });
  await expect(send(new Request('https://example.com/'))).rejects.toMatchObject({ code: 'offline_on' });
  expect(sent).toHaveLength(3);
});

/** The first address of this computer that others in its network see. Nothing on the internet is asked in these tests. */
const own = Object.values(networkInterfaces()).flatMap((list) => list ?? []).find(({ family, internal, address }) => family === 'IPv4' && !internal && !address.startsWith('169.254.'))?.address;

describe('every way out', () => {
  const away: string[] = [];
  const here: string[] = [];
  let servers: ReturnType<typeof Bun.serve>[] = [];
  const serve = (hostname: string, heard: string[]) => {
    const server = Bun.serve({
      hostname, port: 0,
      fetch(request, self) {
        // A proxy is asked with the whole address of another server.
        const { pathname, host } = new URL(request.url);
        heard.push(host === `${hostname}:${self.port}` || host === `localhost:${self.port}` ? pathname : `proxy for ${host}`);
        if (pathname === '/socket') return self.upgrade(request) ? undefined : new Response('', { status: 400 });
        // What LM Studio says of a model that is ready: not where it runs.
        if (pathname === '/api/v1/models' && hostname === '127.0.0.1') return Response.json({ models: [{ key: 'invented', type: 'llm', loaded_instances: [{ id: 'invented' }] }] });
        // Ollama says of one model that its file is here, and knows no other. That is also what a program says that is not Ollama.
        if (['/api/show', '/api/chat'].includes(pathname) && hostname === '127.0.0.1') return request.json().then(({ model }) => model !== 'proven:1b' ? new Response('arrived', { status: 404 })
          : Response.json(pathname === '/api/show' ? { details: { format: 'gguf' } } : { message: { role: 'assistant', content: 'arrived' }, done: true, done_reason: 'stop', prompt_eval_count: 1, eval_count: 1 }));
        if (pathname === '/leads-away') return Response.redirect(`http://${own}:${servers[0]!.port}/led`);
        return new Response('arrived', { status: pathname.startsWith('/api') || pathname.startsWith('/v1') ? 404 : 200 });
      },
      websocket: { message() {} },
    });
    servers.push(server);
    return `http://${hostname}:${server.port}`;
  };
  let places: [string, string];
  beforeAll(() => { if (own) places = [serve(own, away), serve('127.0.0.1', here)]; });
  afterAll(() => { for (const server of servers) server.stop(true); servers = []; });

  async function tries(env: Record<string, string>) {
    away.length = here.length = 0;
    const { LUMEN_OFFLINE: _, ...rest } = process.env;
    const child = Bun.spawn([process.execPath, join(import.meta.dir, 'fixtures', 'offline-ways.ts'), ...places], { env: { ...rest, ...env }, stdout: 'pipe', stderr: 'pipe' });
    const [out, errors] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    const last = out.trim().split('\n').at(-1) ?? '';
    if (!last.startsWith('{')) throw new Error(`No results: ${out.slice(-1_000)} ${errors.slice(-2_000)}`);
    return { results: JSON.parse(last) as Record<string, unknown>, away: [...away], here: [...here] };
  }

  test('the measurement sees requests without the switch', async () => {
    expect(own).toBeString();
    const { results, away, here } = await tries({});
    expect(results).toMatchObject({ 'fetch away': 'arrived', 'fetch away, as a request': 'arrived', 'fetch here': 'arrived', 'led away from here': 'arrived', 'socket away': 'open', 'socket here': 'open', 'commands to LM Studio': 2, 'meta': false, 'web': true, 'words to Ollama here': 'arrived' });
    expect(away).toEqual(expect.arrayContaining(['/fetch', '/request', '/led', '/socket', '/v1beta/interactions']));
    expect(away.some((path) => path.startsWith('/api/v1/') || path.startsWith('/v1/'))).toBe(true);
    expect(here).toEqual(expect.arrayContaining(['/api/pull', '/v1/chat/completions', '/v1/embeddings', '/api/embed']));
    expect(here.filter((path) => path === '/v1/chat/completions').length).toBeGreaterThan(1);
    expect(away).toContain('/api/show');
  }, 60_000);

  test('and none of them with it, while this computer still answers', async () => {
    const { results, away, here } = await tries({ LUMEN_OFFLINE: '1' });
    expect(away).toEqual([]);
    expect(here.filter((path) => !path.startsWith('/api/')).sort()).toEqual(['/here', '/here', '/leads-away', '/socket']);
    // Which models there are may still be asked, as that gives nothing away. Only the proven one gets words.
    expect(here.filter((path) => ['/api/chat', '/api/embed', '/api/pull'].includes(path))).toEqual(['/api/chat']);
    const { 'led away from here': led, 'a file': file, 'keys read': keys, usage, 'settings changed': changed, ...rest } = results;
    expect(['arrived', 'offline_on']).not.toContain(led as string);
    expect(file).toStartWith('read');
    expect(rest).toEqual({
      'fetch away': 'offline_on', 'fetch away, as a request': 'offline_on', 'fetch here': 'arrived', 'fetch here, by its other name': 'arrived',
      'socket away': 'offline_on', 'socket here': 'open', 'talk': 'offline_on', 'a model for Ollama here': 'offline_on',
      'parts of LM Studio': 'offline_on', 'sizes from LM Studio': 'offline_lmstudio', 'commands to LM Studio': 0, 'meaning from LM Studio here': 'offline_lmstudio', 'words to LM Studio here': 'offline_lmstudio',
      'meaning from another program': 'offline_unproven', 'words to another program here': 'offline_unproven', 'words to Ollama here': 'arrived',
      'meta': true, 'LM Studio at another computer': 'offline_on', 'Ollama at another computer': 'offline_on', 'web': false,
      'a cloud model': 'offline_on', 'the list of cloud models': 'offline_on', 'dictation': 'offline_on', 'cloud index': 'offline_on, 0 ready',
      'a web page': 'offline_on', 'a name': 'offline_on', 'a download': 'offline_on', 'install an engine': 'offline_on',
      'start LM Studio': 'offline_app', 'open Ollama': 'offline_app', 'look for an update': 'offline_on', 'update': 'offline_on', 'git': 0,
    });
    // Nobody is asked for a key, nothing is counted as spent, and no choice of the person is changed.
    expect([keys, usage, changed]).toEqual([0, [], []]);
  }, 60_000);

  test('a value nobody meant closes it too, and a proxy is not asked for this computer', async () => {
    const { results, away, here } = await tries({ LUMEN_OFFLINE: 'false', HTTP_PROXY: places[0], http_proxy: places[0], ALL_PROXY: places[0] });
    expect([away, results['fetch away'], results['fetch here'], results.meta]).toEqual([[], 'offline_on', 'arrived', true]);
    expect(here).toContain('/here');
  }, 60_000);
});

/** What a Lumen that has started here says it can do. */
async function featuresOf(home: string) {
  const address = serviceOrigin(readInstance(home)?.port);
  const token = readFileSync(tokenPath(home), 'utf8').trim();
  if (!/^[\w-]{43}$/.test(token)) throw new Error('Invalid test token');
  const response = await fetch(serviceURL(address, '/api/meta'), {
    redirect: 'error', headers: { 'x-lumen-token': token },
  });
  return ((await response.json()) as { features: string[] }).features;
}

test('the program itself says that it is offline', async () => {
  const features = async (offline?: string) => {
    const { home, cleanup } = temporaryHome();
    const before = process.env.LUMEN_OFFLINE;
    if (offline !== undefined) process.env.LUMEN_OFFLINE = offline;
    const child = cli(home);
    if (before === undefined) delete process.env.LUMEN_OFFLINE; else process.env.LUMEN_OFFLINE = before;
    try {
      expect(await until(() => readInstance(home)?.pid === child.pid, START)).toBe(true);
      return await featuresOf(home);
    } finally { await end(child); cleanup(); }
  };
  expect(await features('1')).toContain('offline');
  expect(await features()).not.toContain('offline');
}, START * 2);

test('the process that reads a file is told as well, also by an empty value', async () => {
  const spawn = spyOn(Bun, 'spawn');
  const before = process.env.LUMEN_OFFLINE;
  try {
    for (const value of ['1', '', undefined]) {
      if (value === undefined) delete process.env.LUMEN_OFFLINE; else process.env.LUMEN_OFFLINE = value;
      await readApart(Buffer.from('a,b\n1,2\n'), 'table:csv');
      const [, options] = spawn.mock.calls.at(-1) as unknown as [string[], { env: Record<string, string> }];
      // Where the switch can change later, this process is closed from its start.
      expect(options.env.LUMEN_OFFLINE).toBe((value ?? (canSwitch() ? '1' : undefined)) as string);
    }
  } finally {
    if (before === undefined) delete process.env.LUMEN_OFFLINE; else process.env.LUMEN_OFFLINE = before;
    spawn.mockRestore();
  }
});

// The app starts Lumen through its guardian, which hands on only what it names.
test.skipIf(process.platform === 'win32')('the guardian of the app hands the switch on', async () => {
  const features = async (offline?: string) => {
    const { home, cleanup } = temporaryHome();
    // The installed program is one file. Here it is this script, so that the guardian itself is the real one.
    const program = join(home, 'lumen');
    writeFileSync(program, `#!/bin/sh\ncd '${checkout}' && exec '${process.execPath}' ${cliEntry} "$@"\n`, { mode: 0o700 });
    const { LUMEN_OFFLINE: _, ...rest } = process.env;
    const guard = Bun.spawn([process.execPath, join(import.meta.dir, 'fixtures', 'offline-guard.ts'), program], {
      env: { ...rest, LUMEN_HOME: home, ...(offline !== undefined && { LUMEN_OFFLINE: offline }) }, stdio: ['pipe', 'pipe', 'ignore'],
    });
    try {
      expect(await until(() => readInstance(home), START)).toBe(true);
      return await featuresOf(home);
    } finally { guard.stdin.end(); await guard.exited; cleanup(); }
  };
  expect(await features('1')).toContain('offline');
  expect(await features('')).toContain('offline');
  expect(await features()).not.toContain('offline');
}, START * 3);

/** Files that open a connection or start a program, each looked at for the switch. One more here means one more to look at. */
const files = (folder: string): string[] => readdirSync(join(checkout, folder), { withFileTypes: true }).flatMap((item) => {
  const path = `${folder}/${item.name}`;
  return item.isDirectory() ? path === 'src/ui' ? [] : files(path) : /\.tsx?$/.test(path) ? [path] : [];
});
const holding = (pattern: RegExp) => files('src').filter((path) => pattern.test(readFileSync(join(checkout, path), 'utf8'))).sort();

test('no other file has a way out of its own', () => {
  const ways = holding(/(?:from|import\(|require\()\s*['"](?:node:)?(?:https?|http2|net|tls|dgram|dns|dns\/promises|ws|undici|@google\/genai\/node)['"]|Bun\.(?:connect|udpSocket|listen|dns|fetch|redis|sql|s3|S3Client|RedisClient)\b|new WebSocket|EventSource\b/);
  // `local-url.ts` only asks what kind of number an address is.
  expect(ways).toEqual(['src/data/url-source.ts', 'src/llm/local-url.ts', 'src/net/public-address.ts', 'src/voice/gemini-live.ts']);
  for (const path of ways) if (path !== 'src/llm/local-url.ts') expect(readFileSync(join(checkout, path), 'utf8')).toContain('refuseOffline();');
  // Before all else, or a library could keep an open way from before.
  for (const path of ['src/cli.ts', 'src/data/document-child.ts']) expect(/^import .*$/m.exec(readFileSync(join(checkout, path), 'utf8'))![0]).toContain("/net/offline'");
  // The desktop service can change later, so its gate has to be there from the start.
  expect(/^import .*$/m.exec(readFileSync(join(checkout, 'src/desktop-service.ts'), 'utf8'))![0]).toBe("import './net/offline-gate';");
  // A worker gets a `fetch` of its own, which nobody closed. One watches time and memory, the other looks after the app's own files.
  expect(holding(/new (?:Shared)?Worker\(|worker_threads/)).toEqual(['src/data/document-child.ts', 'src/desktop/runtime.ts', 'src/desktop/worker.ts']);
});

test('no other file starts a program', () => {
  expect(holding(/\bspawn(?:Sync)?\(|\bexecFile|child_process|Bun\.\$/)).toEqual(STARTS);
});
const STARTS = [
  'src/binary-update.ts', 'src/cli-instance.ts', 'src/cli-upgrade-runtime.ts', 'src/cli.ts', 'src/data/media.ts', 'src/data/picture-run.ts', 'src/data/text-extract.ts',
  'src/desktop/guardian.ts', 'src/desktop/open.ts', 'src/desktop/unix.ts', 'src/desktop/verified-guardian.ts', 'src/desktop/verified.ts', 'src/desktop/windows-runtime.ts', 'src/desktop/windows.ts', 'src/local-ai/lms-command.ts',
  'src/local-ai/machine.ts', 'src/local-ai/runtime-install.ts', 'src/mind/large-folders.ts', 'src/mind/picker.ts', 'src/previews/source-file.ts', 'src/samples/routes.ts',
  'src/secrets/key-viewer.ts', 'src/secrets/mac-keychain.ts', 'src/server/update-routes.ts', 'src/server/voice-routes.ts', 'src/update/windows.ts', 'src/upgrade-launch.ts',
  'src/voice/local-speech.ts', 'src/voice/speaker.ts',
];

test('offline rechecks forwarding after load and on retry even when the project permits cloud', () => {
  for (const flag of ['0', '1']) {
    const result = Bun.spawnSync([process.execPath, join(import.meta.dir, 'fixtures/offline-forwarding.ts')], {
      env: { PATH: process.env.PATH, LUMEN_OFFLINE: flag, LUMEN_KEYCHAIN: 'off' }, stdout: 'pipe', stderr: 'pipe',
    });
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout.toString())).toEqual(flag === '1' ? { checks: 3, words: 0 } : { checks: 1, words: 2 });
  }
});
