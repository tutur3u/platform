import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { request as httpRequest } from 'node:http';
import { openApp } from '../src/app';
import { buildAssets } from '../src/server/assets';
import { startServer, TOKEN_HEADER } from '../src/server/server';
import { newSessionToken } from '../src/server/token';
import { memoryKeychain, temporaryHome } from './helpers';

const temporary = temporaryHome();
const app = openApp(temporary.home, { keychain: memoryKeychain() });
const token = newSessionToken();
let server: ReturnType<typeof startServer>;
let base = '';

beforeAll(async () => {
  server = startServer({ port: 0, token, routes: app.routes, assets: await buildAssets() });
  base = `http://127.0.0.1:${server.port}`;
  // Building the interface takes a few seconds on a busy computer.
}, 30_000);
afterAll(() => {
  server.stop(true);
  app.db.close();
  temporary.cleanup();
});

const call = (path: string, init: RequestInit & { headers?: Record<string, string> } = {}) =>
  fetch(`${base}${path}`, {
    ...init,
    headers: { [TOKEN_HEADER]: token, 'content-type': 'application/json', ...init.headers },
  });

/** `fetch` does not allow setting Host, so a rebound name is sent by hand. */
const statusWithHost = (host: string, path: string) =>
  new Promise<number>((resolve, reject) => {
    httpRequest(
      { host: '127.0.0.1', port: server.port, path, headers: { host, [TOKEN_HEADER]: token } },
      (response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
      }
    )
      .on('error', reject)
      .end();
  });

describe('interface files', () => {
  test('the page names every file its start needs', async () => {
    const page = await (await fetch(base)).text();
    const named = [...page.matchAll(/rel="modulepreload" href="([^"]+)"/g)].map((match) => match[1]!);
    expect(named.length).toBeGreaterThan(0);
    for (const path of named) expect((await fetch(base + path)).status).toBe(200);
  });

  test('fonts of formulas are files of their own', async () => {
    const css = await (await fetch(`${base}/assets/app.css`)).text();
    const faces = (css.match(/@font-face\s*{[^}]*}/g) ?? []).filter((face) => /KaTeX/.test(face));
    expect(faces.length).toBeGreaterThan(10);
    for (const face of faces) {
      expect(face).not.toContain('data:');
      const font = await fetch(base + face.match(/url\((\/assets\/math-\w+\.woff2)\)/)![1]);
      expect(font.headers.get('content-type')).toBe('font/woff2');
      expect(Buffer.from(await font.arrayBuffer()).subarray(0, 4).toString()).toBe('wOF2');
    }
  });
});

describe('local API protection', () => {
  test('refuses a missing or wrong token', async () => {
    for (const given of ['', 'wrong', `${token}x`, newSessionToken()]) {
      const response = await call('/api/collections', { headers: { [TOKEN_HEADER]: given } });
      expect(response.status).toBe(401);
    }
    expect((await fetch(`${base}/api/collections`)).status).toBe(401);
  });

  test('refuses writes without the token header', async () => {
    const before = app.store.listRecords('default-notes').total;
    const response = await fetch(`${base}/api/collections/default-notes/records`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ data: { title: 'forged' } }),
    });
    expect(response.status).toBe(401);
    expect(app.store.listRecords('default-notes').total).toBe(before);
  });

  test('refuses a rebound host name, for the page as well as the API', async () => {
    for (const host of ['attacker.example', `attacker.example:${server.port}`, '127.0.0.1:1']) {
      expect(await statusWithHost(host, '/api/collections')).toBe(403);
      expect(await statusWithHost(host, '/')).toBe(403);
    }
    expect(await statusWithHost(`localhost:${server.port}`, '/api/collections')).toBe(200);
  });

  test('refuses a foreign origin and never grants CORS', async () => {
    const foreign = await call('/api/collections', { headers: { origin: 'https://attacker.example' } });
    expect(foreign.status).toBe(403);
    const preflight = await fetch(`${base}/api/collections`, {
      method: 'OPTIONS',
      headers: { origin: 'https://attacker.example', 'access-control-request-method': 'POST' },
    });
    expect(preflight.headers.get('access-control-allow-origin')).toBeNull();
    const own = await call('/api/collections', { headers: { origin: base } });
    expect(own.status).toBe(200);
    expect(own.headers.get('access-control-allow-origin')).toBeNull();
  });

  test('serves the page with a strict content security policy', async () => {
    const page = await fetch(base);
    expect(page.status).toBe(200);
    const policy = page.headers.get('content-security-policy') ?? '';
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("script-src 'self'");
    expect(policy).not.toContain('unsafe');
    expect(await page.text()).not.toContain(token);
    for (const asset of ['/assets/app.js', '/assets/app.css']) {
      expect((await fetch(`${base}${asset}`)).status).toBe(200);
    }
    expect((await fetch(`${base}/../package.json`)).status).toBe(404);
  });
});

describe('journey: a dataset from creation to export', () => {
  test('create, add, generate, edit, search, export, delete', async () => {
    const created = await call('/api/collections', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Books',
        fields: [
          { key: 'title', label: 'Title', type: 'text' },
          { key: 'pages', label: 'Pages', type: 'number' },
        ],
      }),
    });
    expect(created.status).toBe(200);
    const { id } = (await created.json()) as { id: string };

    const added = await call(`/api/collections/${id}/records`, {
      method: 'POST',
      body: JSON.stringify({ data: { title: 'Dune', pages: 412 } }),
    });
    const record = (await added.json()) as { id: string };

    const generated = await call(`/api/collections/${id}/generate`, {
      method: 'POST',
      body: JSON.stringify({ provider: 'sample', instruction: 'more books', count: 3 }),
    });
    expect(generated.status).toBe(200);

    await call(`/api/records/${record.id}`, {
      method: 'PUT',
      body: JSON.stringify({ data: { title: 'Dune Messiah', pages: 256 } }),
    });
    const found = await (await call(`/api/collections/${id}/records?search=messiah`)).json();
    expect((found as { total: number }).total).toBe(1);

    const exported = await (await call(`/api/collections/${id}/export?format=csv`)).json();
    expect((exported as { content: string }).content).toContain('Dune Messiah,256');

    expect((await call(`/api/records/${record.id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await call(`/api/collections/${id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await call(`/api/collections/${id}/records`)).status).toBe(404);
  });

  test('bad input gets a code, not a crash', async () => {
    const notJson = await call('/api/collections', { method: 'POST', body: '{' });
    expect(notJson.status).toBe(400);
    const invalid = await call('/api/collections/default-tasks/records', {
      method: 'POST',
      body: JSON.stringify({ data: { title: 'x', priority: 'urgent' } }),
    });
    expect(((await invalid.json()) as { error: string }).error).toBe('invalid_record');
  });
});
