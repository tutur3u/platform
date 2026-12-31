import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { localDevEnvironment } from '../server/dev-environment';
import {
  DEV_SERVER_CONSTANT,
  loopbackOrigin,
  startBridgeDevServerPlugin,
  startBridgeLocalWorkerPlugin,
} from './dev-server';

describe('startBridgeDevServerPlugin', () => {
  const plugin = startBridgeDevServerPlugin();
  const constant = (command: string, isPreview?: boolean) =>
    plugin.config({}, { command, isPreview }).define[DEV_SERVER_CONSTANT];

  it('is true only for a non-preview serve, whatever NODE_ENV says', () => {
    for (const nodeEnv of ['development', 'production', 'test']) {
      vi.stubEnv('NODE_ENV', nodeEnv);
      expect(constant('serve', false)).toBe('true');
      expect(constant('serve')).toBe('true');
      expect(constant('serve', true)).toBe('false');
      expect(constant('build')).toBe('false');
    }
    vi.unstubAllEnvs();
  });

  it('stops a build that sets the constant or lost it', () => {
    const resolve = (define: object, environments = {}) =>
      plugin.configResolved({
        command: 'build',
        define: define as Record<string, unknown>,
        environments,
      });
    const off = { [DEV_SERVER_CONSTANT]: 'false' };
    expect(() => resolve(off, { rsc: { define: off }, ssr: {} })).not.toThrow();
    for (const value of ['true', true, 'globalThis.dev'])
      expect(() => resolve({ [DEV_SERVER_CONSTANT]: value })).toThrow('shared');
    expect(() => resolve({})).toThrow('shared');
    expect(() =>
      resolve(off, { rsc: { define: { [DEV_SERVER_CONSTANT]: 'true' } } })
    ).toThrow('rsc');
  });
});

describe('localDevEnvironment', () => {
  it('sends central API calls to the local Web app or the address it is given', () => {
    const local = localDevEnvironment({ A: 'a' });
    expect(local.A).toBe('a');
    expect(new URL(local.INTERNAL_WEB_API_ORIGIN ?? '').hostname).toMatch(
      /(?:^|\.)localhost$/u
    );
    expect(
      localDevEnvironment({ INTERNAL_WEB_API_ORIGIN: 'http://localhost:9' })
        .INTERNAL_WEB_API_ORIGIN
    ).toBe('http://localhost:9');
  });
});

describe('loopbackOrigin', () => {
  it('keeps the port of loopback hosts and refuses every other host', () => {
    expect(loopbackOrigin('localhost:3000')).toBe('http://localhost:3000');
    expect(loopbackOrigin('app.localhost:1355')).toBe(
      'http://app.localhost:1355'
    );
    expect(loopbackOrigin(undefined)).toBe('http://127.0.0.1');
    for (const host of [
      'foreign.example',
      'localhost.foreign.example',
      'localhost:3000/x',
      'user@foreign.example',
      '',
      ' ',
    ])
      expect(loopbackOrigin(host), host).toBeNull();
  });
});

type Middleware = Parameters<
  Parameters<
    ReturnType<typeof startBridgeLocalWorkerPlugin>['configureServer']
  >[0]['middlewares']['use']
>[0];

describe('startBridgeLocalWorkerPlugin', () => {
  let appDir: string;
  let close: () => Promise<void>;
  let port: number;
  const fetch = vi.fn(
    async (request: Request, _env: Record<string, unknown>) =>
      new Response(`${request.method} ${request.url} ${await request.text()}`, {
        status: 201,
        headers: [
          ['x-app', 'yes'],
          ['set-cookie', 'a=1'],
          ['set-cookie', 'b=2'],
        ],
      })
  );

  beforeEach(async () => {
    fetch.mockClear();
    appDir = mkdtempSync(join(tmpdir(), 'start-bridge-local-worker-'));
    mkdirSync(join(appDir, 'public'));
    writeFileSync(join(appDir, 'public/icon.svg'), '<svg/>');
    writeFileSync(join(appDir, 'secret.txt'), 'private');
    let middleware: Middleware | undefined;
    const runner = {
      import: async (file: string) =>
        file.endsWith('dev-environment.ts')
          ? { localDevEnvironment: () => ({ FROM: 'process' }) }
          : { default: { fetch } },
    };
    startBridgeLocalWorkerPlugin({ appDir }).configureServer({
      environments: { ssr: { runner } },
      middlewares: { use: (handler) => (middleware = handler) },
    });
    const server = createServer((req, res) =>
      middleware?.(req, res, (error) => {
        res.statusCode = error ? 500 : 299;
        res.end('vite');
      })
    );
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    port = (server.address() as { port: number }).port;
    close = () => new Promise((done) => server.close(() => done()));
  });
  afterEach(async () => {
    await close();
    rmSync(appDir, { recursive: true, force: true });
  });

  const send = (
    path: string,
    { host = `localhost:${port}`, method = 'GET', body = '' } = {}
  ) =>
    new Promise<{
      status?: number;
      headers: Record<string, unknown>;
      body: string;
    }>((done, fail) => {
      const req = httpRequest(
        { host: '127.0.0.1', port, path, method, headers: { host } },
        (res) => {
          let text = '';
          res.on('data', (chunk) => (text += chunk));
          res.on('end', () =>
            done({ status: res.statusCode, headers: res.headers, body: text })
          );
        }
      );
      req.on('error', fail);
      req.end(body);
    });

  it('answers through the Worker with its status, headers and cookies', async () => {
    const response = await send('/en?q=1', { method: 'POST', body: 'hello' });
    expect(response.status).toBe(201);
    expect(response.body).toBe(`POST http://localhost:${port}/en?q=1 hello`);
    expect(response.headers['x-app']).toBe('yes');
    expect(response.headers['set-cookie']).toEqual(['a=1', 'b=2']);
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ FROM: 'process' });
  });

  it('refuses a foreign host before loading the Worker', async () => {
    const response = await send('/', { host: 'foreign.example' });
    expect(response.status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('leaves Vite modules and public files to Vite', async () => {
    for (const path of ['/@vite/client', '/src/router.tsx', '/icon.svg'])
      expect((await send(path)).status, path).toBe(299);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('serves ASSETS from public only', async () => {
    await send('/en');
    const assets = fetch.mock.calls[0]?.[1].ASSETS as {
      fetch(url: string): Promise<Response>;
    };
    expect(await (await assets.fetch('http://x/icon.svg')).text()).toBe(
      '<svg/>'
    );
    for (const path of ['/missing.svg', '/..%2fsecret.txt', '/'])
      expect((await assets.fetch(`http://x${path}`)).status, path).toBe(404);
  });
});
