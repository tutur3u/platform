// @vitest-environment node

import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { expect, test } from 'vitest';
import { STRICT_NAVIGATION_VARY_HEADER } from '../src/one-origin-routing';

const repo = fileURLToPath(new URL('../../../', import.meta.url));

function rawHttpRequest(port, { method = 'GET', target, host, headers = {} }) {
  return new Promise((resolve, reject) => {
    const lines = [
      `${method} ${target} HTTP/1.1`,
      `Host: ${host}`,
      ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`),
      'Connection: close',
      '',
      '',
    ];
    const sock = net.connect(port, '127.0.0.1', () => {
      sock.write(lines.join('\r\n'));
    });
    sock.setTimeout(5000, () => {
      sock.destroy();
      reject(new Error(`Timeout waiting for workerd response on ${target}`));
    });
    let raw = '';
    sock.on('data', (chunk) => {
      raw += chunk.toString('utf8');
    });
    sock.on('end', () => {
      const split = raw.indexOf('\r\n\r\n');
      const head = split === -1 ? raw : raw.slice(0, split);
      const body = split === -1 ? '' : raw.slice(split + 4);
      const [statusLine = '', ...headerLines] = head.split('\r\n');
      const status = Number(statusLine.split(' ')[1] ?? 0);
      const parsedHeaders = new Map();
      for (const line of headerLines) {
        const idx = line.indexOf(':');
        if (idx === -1) continue;
        parsedHeaders.set(
          line.slice(0, idx).trim().toLowerCase(),
          line.slice(idx + 1).trim()
        );
      }
      resolve({ status, headers: parsedHeaders, body });
    });
    sock.on('error', reject);
  });
}

const DOC_NAV_HEADERS = {
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Dest': 'document',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};

test('real workerd runtime proves request.url normalization vs preserved encodings, pass-through Vary and redirect safety', async () => {
  const workerSource = `
      import { handleSubdomainRedirect } from './apps/gateway/src/subdomain-redirect.ts';

      const upstream = (app) => ({
        async fetch(request) {
          const mode = request.headers.get('x-test-vary');
          const headers = { 'content-type': 'application/json' };
          if (mode === 'origin') headers.Vary = 'Origin, accept';
          if (mode === 'star') headers.Vary = '*';
          return new Response(
            JSON.stringify({
              upstream: app,
              receivedUrl: request.url,
              pathname: new URL(request.url).pathname,
            }),
            { status: 200, headers }
          );
        },
      });

      export default {
        async fetch(request) {
          const env = {
            SHARED_HOST: 'tuturuuu.com',
            SUBDOMAIN_REDIRECT_APPS: 'pay,store,chat',
            PAY_LEGACY_REDIRECT_STATUS: '307',
            STORE_LEGACY_REDIRECT_STATUS: '307',
            CHAT_LEGACY_REDIRECT_STATUS: '307',
            APP_PAY: upstream('pay'),
            APP_STORE: upstream('store'),
          };
          const response = await handleSubdomainRedirect(request, env);
          const out = new Response(response.body, response);
          out.headers.set('x-workerd-received-url', request.url);
          return out;
        },
      };
    `;

  const {
    outputFiles: [bundle],
  } = await build({
    absWorkingDir: repo,
    stdin: { contents: workerSource, resolveDir: repo },
    bundle: true,
    write: false,
    platform: 'node',
    conditions: ['workerd', 'worker'],
    format: 'esm',
  });

  const mf = new Miniflare({
    host: '127.0.0.1',
    port: 0,
    workers: [
      {
        config: {
          name: 'subdomain-redirect-workerd-proof',
          compatibilityDate: '2026-10-12',
          manifest: {
            modulesRoot: repo,
            mainModule: 'redirect-proof.mjs',
            modules: {
              'redirect-proof.mjs': { type: 'esm', contents: bundle.text },
            },
          },
        },
      },
    ],
  });

  try {
    const readyUrl = await mf.ready;
    const port = Number(readyUrl.port);

    // 1. Empirical proof of what workerd normalizes BEFORE fetch(request) runs:
    //    dot-segments and raw backslashes arrive already normalized in workerd,
    //    so safety never depends on raw-path dot-segment detection in workerd.
    const dotMachine = await rawHttpRequest(port, {
      target: '/a/%2e%2e/api/build-info',
      host: 'pay.tuturuuu.com',
      headers: DOC_NAV_HEADERS,
    });
    expect(dotMachine.status).toBe(200);
    expect(dotMachine.headers.get('location')).toBeUndefined();
    expect(dotMachine.headers.get('vary')).toBe(STRICT_NAVIGATION_VARY_HEADER);
    expect(dotMachine.headers.get('x-workerd-received-url')).toBe(
      'http://pay.tuturuuu.com/api/build-info'
    );

    const literalDotMachine = await rawHttpRequest(port, {
      target: '/a/../api/build-info',
      host: 'pay.tuturuuu.com',
      headers: DOC_NAV_HEADERS,
    });
    expect(literalDotMachine.status).toBe(200);
    expect(literalDotMachine.headers.get('location')).toBeUndefined();
    expect(literalDotMachine.headers.get('x-workerd-received-url')).toBe(
      'http://pay.tuturuuu.com/api/build-info'
    );

    const literalDotDoc = await rawHttpRequest(port, {
      target: '/a/../dashboard',
      host: 'pay.tuturuuu.com',
      headers: DOC_NAV_HEADERS,
    });
    expect(literalDotDoc.headers.get('x-workerd-received-url')).toBe(
      'http://pay.tuturuuu.com/dashboard'
    );
    expect(literalDotDoc.status).toBe(307);
    expect(literalDotDoc.headers.get('location')).toBe(
      'https://tuturuuu.com/pay/dashboard'
    );

    const dotDoc = await rawHttpRequest(port, {
      target: '/a/%2e%2e/dashboard',
      host: 'pay.tuturuuu.com',
      headers: DOC_NAV_HEADERS,
    });
    expect(dotDoc.headers.get('x-workerd-received-url')).toBe(
      'http://pay.tuturuuu.com/dashboard'
    );
    expect(dotDoc.status).toBe(307);
    expect(dotDoc.headers.get('location')).toBe(
      'https://tuturuuu.com/pay/dashboard'
    );

    const rawBackslash = await rawHttpRequest(port, {
      target: '/a\\dashboard',
      host: 'pay.tuturuuu.com',
      headers: DOC_NAV_HEADERS,
    });
    expect(rawBackslash.headers.get('x-workerd-received-url')).toBe(
      'http://pay.tuturuuu.com/a/dashboard'
    );
    expect(rawBackslash.status).toBe(307);
    expect(rawBackslash.headers.get('location')).toBe(
      'https://tuturuuu.com/pay/a/dashboard'
    );

    // 2. Empirical proof of what workerd PRESERVES raw in request.url and
    //    that every encoded / double-encoded / separator-smuggled vector fails closed.
    for (const target of [
      '/%5Cevil.com',
      '/%2Fapi',
      '/%61pi/x',
      '/%2561pi/x',
      '/%2563heckout/polar',
      '/personal/billing/%73uccess?checkoutId=chk_1',
      '/personal/billing/%2573uccess?checkoutId=chk_1',
    ]) {
      const res = await rawHttpRequest(port, {
        target,
        host: 'pay.tuturuuu.com',
        headers: DOC_NAV_HEADERS,
      });
      expect(res.headers.get('x-workerd-received-url'), target).toBe(
        `http://pay.tuturuuu.com${target}`
      );
      expect(res.status, target).toBe(200);
      expect(res.headers.get('location'), target).toBeUndefined();
      expect(res.headers.get('vary'), target).toBe(
        STRICT_NAVIGATION_VARY_HEADER
      );
    }

    // 3. Pass-through Vary merge in real workerd (existing Vary + Vary: *).
    const mergedVary = await rawHttpRequest(port, {
      target: '/en/x/',
      host: 'pay.tuturuuu.com',
      headers: { ...DOC_NAV_HEADERS, RSC: '1', 'X-Test-Vary': 'origin' },
    });
    expect(mergedVary.status).toBe(200);
    expect(mergedVary.headers.get('vary')).toContain('Origin');
    expect(mergedVary.headers.get('vary')).toContain('Sec-Fetch-Mode');

    const starVary = await rawHttpRequest(port, {
      target: '/en/x/',
      host: 'pay.tuturuuu.com',
      headers: { ...DOC_NAV_HEADERS, RSC: '1', 'X-Test-Vary': 'star' },
    });
    expect(starVary.status).toBe(200);
    expect(starVary.headers.get('vary')).toBe('*');

    // 4. Preserved double-slash, /en prefix, trailing-slash collapse and raw query.
    const doubleSlash = await rawHttpRequest(port, {
      target: '//a',
      host: 'pay.tuturuuu.com',
      headers: DOC_NAV_HEADERS,
    });
    expect(doubleSlash.status).toBe(307);
    expect(doubleSlash.headers.get('location')).toBe(
      'https://tuturuuu.com/pay//a'
    );

    const canonicalDoc = await rawHttpRequest(port, {
      target: '/en/x/?a=1&b=%20',
      host: 'pay.tuturuuu.com',
      headers: DOC_NAV_HEADERS,
    });
    expect(canonicalDoc.status).toBe(307);
    expect(canonicalDoc.headers.get('location')).toBe(
      'https://tuturuuu.com/pay/en/x?a=1&b=%20'
    );

    // 5. Partial Fetch Metadata, RSC, and XHR markers pass through in workerd.
    for (const headers of [
      { 'Sec-Fetch-Dest': 'document', Accept: 'text/html' },
      { ...DOC_NAV_HEADERS, RSC: '1' },
      { ...DOC_NAV_HEADERS, 'X-Requested-With': 'XMLHttpRequest' },
    ]) {
      const res = await rawHttpRequest(port, {
        target: '/en/x/',
        host: 'pay.tuturuuu.com',
        headers,
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('location')).toBeUndefined();
    }

    // 6. Unbound strict host answers 503 with no Location (never 302).
    const unbound = await rawHttpRequest(port, {
      target: '/en/x/',
      host: 'chat.tuturuuu.com',
      headers: DOC_NAV_HEADERS,
    });
    expect(unbound.status).toBe(503);
    expect(unbound.headers.get('location')).toBeUndefined();

    // 7. Storefront alias machine-path parity in workerd.
    const storeApi = await rawHttpRequest(port, {
      target: '/api/build-info',
      host: 'store.tuturuuu.com',
      headers: DOC_NAV_HEADERS,
    });
    expect(storeApi.status).toBe(200);
    expect(storeApi.headers.get('location')).toBeUndefined();

    const storeDoc = await rawHttpRequest(port, {
      target: '/en/demo/?q=1',
      host: 'store.tuturuuu.com',
      headers: DOC_NAV_HEADERS,
    });
    expect(storeDoc.status).toBe(307);
    expect(storeDoc.headers.get('location')).toBe(
      'https://tuturuuu.com/storefront/en/demo?q=1'
    );
  } finally {
    await mf.dispose();
  }
}, 30_000);
