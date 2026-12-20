import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close((error) => (error ? reject(error) : resolvePort(port)));
    });
  });
}

function getRaw(port, path, host) {
  return new Promise((resolveResponse, reject) => {
    const req = httpRequest(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method: 'GET',
        headers: { host },
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () =>
          resolveResponse({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          })
        );
      }
    );
    req.setTimeout(30_000, () => req.destroy(new Error('Dev probe timed out')));
    req.once('error', reject);
    req.end();
  });
}

test(
  'ordinary Storefront dev server serves without 503 when NODE_ENV and secrets are unset',
  { timeout: 90_000 },
  async (t) => {
    const appDir = resolve(fileURLToPath(new URL('../', import.meta.url)));
    const localVp = join(appDir, 'node_modules/.bin/vp');
    const rootVp = resolve(appDir, '../../node_modules/.bin/vp');
    const vpBin = existsSync(localVp)
      ? localVp
      : existsSync(rootVp)
        ? rootVp
        : 'vp';
    const port = await freePort();
    const env = { ...process.env };
    for (const key of [
      'CI',
      'NODE_ENV',
      'VITE_STOREFRONT_NATIVE_PROFILE',
      'INVENTORY_APP_URL',
      'NEXT_PUBLIC_INVENTORY_APP_URL',
      'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
      'INTERNAL_WEB_API_ORIGIN',
      'SUPABASE_SECRET_KEY',
      'TUTURUUU_APP_COORDINATION_SECRET',
    ]) {
      delete env[key];
    }
    env.PORT = String(port);

    let logs = '';
    let exited = null;
    const child = spawn(
      vpBin,
      [
        'dev',
        '--configLoader',
        'runner',
        '--host',
        '127.0.0.1',
        '--port',
        String(port),
        '--strictPort',
      ],
      {
        cwd: appDir,
        env,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    child.stdout.on('data', (chunk) => {
      logs += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      logs += chunk.toString('utf8');
    });
    child.once('exit', (code, signal) => {
      exited = { code, signal };
    });

    t.after(async () => {
      if (exited) return;
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        child.kill('SIGTERM');
      }
      await new Promise((done) => {
        const timer = setTimeout(() => {
          try {
            process.kill(-child.pid, 'SIGKILL');
          } catch {
            child.kill('SIGKILL');
          }
          done();
        }, 3000);
        child.once('exit', () => {
          clearTimeout(timer);
          done();
        });
      });
    });

    let ready = null;
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      if (exited) {
        assert.fail(
          `Storefront dev server exited early (${JSON.stringify(exited)}):\n${logs}`
        );
      }
      try {
        ready = await getRaw(port, '/api/build-info', '127.0.0.1:7822');
        break;
      } catch {
        await new Promise((done) => setTimeout(done, 500));
      }
    }
    assert.ok(ready, `Storefront dev server did not answer in time:\n${logs}`);
    assert.notEqual(
      ready.status,
      503,
      `Dev server returned 503 on /api/build-info:\n${logs}`
    );
    assert.equal(
      ready.status,
      200,
      `Unexpected /api/build-info (${ready.status}): ${ready.body}\n${logs}`
    );
    const info = JSON.parse(ready.body);
    assert.equal(info.appName, 'storefront');

    for (const host of [
      '127.0.0.1:7822',
      'storefront.tuturuuu.localhost:1355',
    ]) {
      const buildInfo = await getRaw(port, '/api/build-info', host);
      assert.equal(
        buildInfo.status,
        200,
        `${host} /api/build-info returned ${buildInfo.status}`
      );
      const root = await getRaw(port, '/', host);
      assert.notEqual(root.status, 503, `${host} / returned 503`);
      assert.equal(
        root.status,
        307,
        `${host} / returned ${root.status} (${root.body.slice(0, 300)})\n${logs}`
      );
      assert.equal(
        new URL(root.headers.location ?? '', `http://${host}`).pathname,
        '/demo'
      );
    }
  }
);
