// Offline turned on and off while Lumen runs in the desktop app. The other computer is a server of the test that counts connections.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { checkout, readInstance } from '../src/cli-instance';
import { tokenPath } from '../src/paths';
import { awayServer, own } from './fixtures/away-server';
import { temporaryHome } from './helpers';
import { serviceOrigin, serviceURL } from './service-endpoint';
import { end, START, until } from './start-helpers';

type Server = Awaited<ReturnType<typeof awayServer>>;
type Said = { status: number; body: Record<string, unknown> };
let away: Server;
let here: Server;
beforeAll(async () => { expect(own).toBeString(); [away, here] = [await awayServer(own!), await awayServer('127.0.0.1')]; });
afterAll(() => { away?.close(); here?.close(); });

/** The service as the app starts it, with a folder that outlives it. */
async function service(folder: string, offline?: string) {
  const home = join(realpathSync(folder), 'data');
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const { LUMEN_OFFLINE: _, ...rest } = process.env;
  const child = Bun.spawn([process.execPath, '--define', 'LUMEN_STANDALONE:true', join(import.meta.dir, 'fixtures', 'offline-service.ts'), 'start', '--port', '0', '--no-open'], {
    cwd: checkout, env: { ...rest, LUMEN_HOME: home, LUMEN_KEYCHAIN: 'off', ...(offline !== undefined && { LUMEN_OFFLINE: offline }) }, stdio: ['ignore', 'ignore', 'pipe'],
  });
  if (!await until(() => readInstance(home)?.pid === child.pid, START)) { await end(child); throw new Error('Not started'); }
  const address = serviceOrigin(readInstance(home)?.port);
  const token = readFileSync(tokenPath(home), 'utf8').trim();
  const call = async (method: string, path: string, body?: object): Promise<Said> => {
    const response = await fetch(serviceURL(address, `/api/${path}`), {
      method, redirect: 'error', headers: { 'x-lumen-token': token, 'content-type': 'application/json' }, ...(body && { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  };
  return {
    call, stop: () => end(child),
    turn: (offline: boolean, turn: number) => call('PUT', 'desktop/offline', { offline, turn }),
    models: (server: Server) => call('PUT', 'local-providers/ollama', { baseURL: `${server.address}/v1` }),
    ask: () => call('POST', 'models/test', { provider: 'ollama', model: 'proven:1b' }),
  };
}
const chats = (server: Server) => server.heard.filter((path) => path === '/api/chat').length;

test('closed until the app says otherwise, ended in the middle, and nothing goes twice', async () => {
  const { home, cleanup } = temporaryHome();
  let lumen = await service(home);
  try {
    // The count itself: one try by hand has to show up.
    await fetch(`${away.address}/ok`, { keepalive: false });
    expect([away.seen.connections, away.heard]).toEqual([1, ['/ok']]);

    expect((await lumen.call('GET', 'meta')).body.features).toEqual(['keys', 'offline-switch']);
    expect((await lumen.call('GET', 'desktop/offline')).body).toEqual({ offline: true, turn: 0 });
    await lumen.models(away);
    expect(await lumen.ask()).toMatchObject({ status: 409, body: { error: 'offline_on' } });
    expect(away.seen.connections).toBe(1);

    expect(await lumen.turn(false, 1)).toEqual({ status: 200, body: { offline: false, turn: 1 } });
    expect((await lumen.ask()).status).toBe(200);
    expect(chats(away)).toBe(1);

    away.seen.holds = true;
    const answer = lumen.ask();
    expect(await until(() => chats(away) === 2, START)).toBe(true);
    expect(await lumen.turn(true, 2)).toEqual({ status: 200, body: { offline: true, turn: 2 } });
    expect(await answer).toMatchObject({ status: 409, body: { error: 'offline_stopped' } });
    expect(await until(() => away.open.size === 0, 5_000)).toBe(true);
    away.seen.holds = false;
    const { connections } = away.seen;
    const words = away.heard.length;

    // A message that was overtaken cannot open it, and ones that nobody means change nothing.
    expect(await lumen.turn(false, 1)).toMatchObject({ status: 409, body: { error: 'offline_turn' } });
    expect(await lumen.turn(false, 2)).toMatchObject({ status: 409, body: { error: 'offline_turn' } });
    expect(await lumen.turn(true, 2)).toEqual({ status: 200, body: { offline: true, turn: 2 } });
    for (const body of [{ offline: false }, { turn: 3 }, { offline: 0, turn: 3 }, { offline: false, turn: 0 }, { offline: false, turn: 2.5 }, { offline: false, turn: '3' }, { offline: false, turn: 3, more: 1 }]) {
      expect(await lumen.call('PUT', 'desktop/offline', body)).toMatchObject({ status: 400, body: { error: 'invalid_request' } });
    }
    expect((await lumen.call('GET', 'desktop/offline')).body).toEqual({ offline: true, turn: 2 });
    expect((await lumen.ask()).body.error).toBe('offline_on');

    // A model on this computer still answers, and so do the records.
    await lumen.models(here);
    expect((await lumen.ask()).status).toBe(200);
    expect(chats(here)).toBe(1);
    expect((await lumen.call('GET', 'collections')).status).toBe(200);
    await lumen.models(away);

    // Whatever it was before, it begins closed.
    await lumen.stop();
    lumen = await service(home, '0');
    expect((await lumen.call('GET', 'desktop/offline')).body).toEqual({ offline: true, turn: 0 });
    expect((await lumen.ask()).body.error).toBe('offline_on');
    expect([away.seen.connections, away.heard.length]).toEqual([connections, words]);

    expect((await lumen.turn(false, 3)).body).toEqual({ offline: false, turn: 3 });
    await Bun.sleep(700);
    expect(chats(away)).toBe(2);
    expect((await lumen.ask()).status).toBe(200);
    expect(chats(away)).toBe(3);

    // An older "on" still closes, the higher number stays, and only a new one opens again.
    expect(await lumen.turn(true, 1)).toEqual({ status: 200, body: { offline: true, turn: 3 } });
    expect((await lumen.ask()).body.error).toBe('offline_on');
    expect((await lumen.turn(false, 3)).body.error).toBe('offline_turn');
    expect((await lumen.turn(false, 4)).body).toEqual({ offline: false, turn: 4 });

    // An answer from this computer ends too, and is not asked for again.
    await lumen.models(here);
    here.seen.holds = true;
    const before = chats(here);
    const local = lumen.ask();
    expect(await until(() => chats(here) === before + 1, START)).toBe(true);
    await lumen.turn(true, 5);
    expect((await local).body.error).toBe('offline_stopped');
    await Bun.sleep(300);
    expect(chats(here)).toBe(before + 1);
  } finally { away.seen.holds = here.seen.holds = false; await lumen.stop(); cleanup(); }
}, START * 4);

test('started offline, it cannot be opened', async () => {
  const { home, cleanup } = temporaryHome();
  const before = away.seen.connections;
  const lumen = await service(home, '1');
  try {
    expect((await lumen.call('GET', 'meta')).body.features).toEqual(['keys', 'offline']);
    expect(await lumen.turn(false, 1)).toMatchObject({ status: 409, body: { error: 'offline_on' } });
    expect(await lumen.turn(true, 1)).toEqual({ status: 200, body: { offline: true, turn: 1 } });
    await lumen.models(away);
    expect((await lumen.ask()).body.error).toBe('offline_on');
    expect(away.seen.connections).toBe(before);
  } finally { await lumen.stop(); cleanup(); }
}, START * 2);

test('everything under way ends, programs too, and nothing begins again by itself', async () => {
  const { home, cleanup } = temporaryHome();
  try {
    const { LUMEN_OFFLINE: _, ...env } = process.env;
    // Bun looks for programs in the PATH it was started with, so the stand-ins have to be in it from the beginning.
    const child = Bun.spawn([process.execPath, join(import.meta.dir, 'fixtures', 'offline-closing.ts'), home], { env: { ...env, PATH: `${home}:${env.PATH}` }, stdout: 'pipe', stderr: 'pipe' });
    const [out, errors] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    const last = out.trim().split('\n').at(-1) ?? '';
    if (!last.startsWith('{')) throw new Error(`No results: ${out.slice(-1_000)} ${errors.slice(-2_000)}`);
    const mac = process.platform === 'darwin';
    expect(JSON.parse(last)).toEqual({
      'while open': 'arrived', 'under way': true, 'kept after an answer': 0,
      ended: { 'a request': 'offline_stopped', 'an answer on its way': 'ended', 'a web page': 'offline_stopped', 'a command of LM Studio': 'offline_stopped', 'an update of LM Studio': 'offline_lmstudio_loads', 'an update before its command': 'offline_stopped', 'a model for LM Studio': 'offline_lmstudio_loads', 'an order LM Studio did not answer yet': 'offline_lmstudio_loads', 'half an answer about a download': 'offline_lmstudio_loads' },
      'a load after its memory check': [1, 'offline_stopped', 0], 'work inside it': ['offline_stopped', 'offline_stopped', 'offline_stopped', 'offline_stopped', 'offline_stopped'],
      'the next step': 'offline_stopped', 'the next step of an answer': 'offline_stopped', 'commands begun': 2, 'a step after opening': 'offline_stopped',
      'confirmed in time': true, 'open to the other computer': 0, 'programs from before': 0, 'programs now': mac ? 1 : 0,
      next: 'offline_on', ahead: 'offline_on', 'this computer': 'arrived', ...(!mac && { 'start again': 'offline_app' }),
      'connections while closed': 0, 'asked again by itself': 0, reopened: [false, 'arrived'],
      'after three changes': [true, 'offline_on', mac ? 1 : 0], 'programs in the end': true,
    });
  } finally { cleanup(); }
}, 60_000);
