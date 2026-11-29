// @vitest-environment node

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { Miniflare, Response } from 'miniflare';
import { expect, test } from 'vitest';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const compatibilityFlags = ['nodejs_compat', 'global_fetch_strictly_public'];
const platforms = [
  ['admin', '2026-10-12', 'apps/admin/void.config.ts'],
  ['web', '2026-11-21', 'apps/web/cloudflare.config.ts'],
];
const host = 'fixture.example.com';
const origin = `https://${host}`;

// Keep workerd, HTTP dispatch and fetcher code real. Stub only external services
// (and Node DNS for the dispatcher regression's offline negative control).
const fixtures = {
  'server-only': 'export {};',
  'node:dns/promises':
    "export const lookup = async () => [{ address: '93.184.216.34', family: 4 }];",
  '@tuturuuu/storage-core/workspace-storage-provider': `
    export async function uploadWorkspaceStorageFileDirect(_wsId, path) {
      return { path, fullPath: path };
    }
    export function deleteWorkspaceStorageObjectByPath() { throw Error('unexpected delete'); }
  `,
  '@tuturuuu/utils/uuid-helper':
    'export const generateRandomUUID = () => crypto.randomUUID();',
  '@tuturuuu/supabase/next/server':
    "export function createAdminClient() { throw Error('unexpected database access'); }",
  './cache':
    "export function invalidateWorkspaceExternalProjectCache() { throw Error('unexpected cache invalidation'); }",
  './upload-sanitize': `
    export const MALFORMED_IMAGE_MESSAGE = 'unused';
    export function sanitizeExternalProjectUpload() { throw Error('unexpected sanitization'); }
  `,
  './domain-repository': `export async function listEnabledManagedCronDomains() { return ['${host}']; }`,
  './rpc': `
    export const ensureRpcArray = (rows) => rows;
    export async function callManagedCronRpc(name) {
      if (name === 'managed_cron_claim_external_job') {
        return [{
          active: true, endpoint_url: '${origin}/cron', headers_config: [],
          http_method: 'POST', id: 'fixture-job', name: 'fixture',
          retry_count: 0, schedule: '0 * * * *', schedule_timezone: 'UTC',
          timeout_ms: 5000, ws_id: 'fixture-workspace',
        }];
      }
      if (name === 'managed_cron_record_execution') return null;
      throw new Error('Unexpected cron RPC: ' + name);
    }
  `,
};

const fixturePlugin = {
  name: 'public-fetch-fixtures',
  setup(builder) {
    builder.onResolve({ filter: /.*/ }, ({ path, importer }) => {
      if (!Object.hasOwn(fixtures, path)) return;
      if (path.startsWith('./') && !importer.includes('/apps/')) return;
      if (
        path.startsWith('node:') &&
        !importer.includes('/apps/') &&
        !importer.includes('/packages/')
      )
        return;
      return { path, namespace: 'fixture' };
    });
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({
      contents: fixtures[path],
      loader: 'js',
    }));
  },
};

function workerEntry(app) {
  const lib = `./apps/${app}/src/lib`;
  return `
    ${app === 'web' ? "import './apps/web/cloudflare/vinext/install-workers-fetch';" : ''}
    import { mirrorExternalMessageAttachments, readAttachmentBytes } from '${lib}/ai-agents/external-chat-attachments';
    import { fetchChatLinkPreview } from '${lib}/chat/link-preview';
    import { runExternalManagedCronJobNow } from '${lib}/managed-cron/service';
    import { fetchZaloPersonalAttachment } from './packages/ai/src/chat-sdk/zalo-personal-attachment';
    import { fetchPublicUrl } from './packages/utils/src/public-fetch/server';
    ${app === 'web' ? "import { fetchManagedAsset } from './apps/web/src/lib/external-projects/managed-asset-import';" : ''}
    const origin = '${origin}';
    const helper = (path, overrides) => fetchPublicUrl(origin + path, {
      validation: { errors: {
        scheme: 'bad scheme', credentials: 'bad credentials', port: 'bad port',
        host: 'blocked host', dns: 'blocked DNS',
      } },
      headers: {}, maxRedirects: 1, maxBytes: 8, timeoutMs: 3500, ...overrides,
    });
    const probes = {
      async external() {
        const bytes = await readAttachmentBytes({ url: origin + '/external' });
        return new TextDecoder().decode(bytes);
      },
      async externalMirror() {
        const [attachment] = await mirrorExternalMessageAttachments({
          adapter: 'fixture', channelId: 'fixture-channel',
          externalMessageId: 'fixture-message', externalThreadId: 'fixture-thread',
          wsId: 'fixture-workspace',
          message: { attachments: [{ url: origin + '/external', name: 'fixture.bin' }] },
        });
        return attachment?.sizeBytes ?? null;
      },
      platformPreview: () => fetchChatLinkPreview(origin + '/platform-redirect'),
      async preview() {
        const { title, url } = await fetchChatLinkPreview(origin + '/preview#input');
        return { title, url };
      },
      async cron() {
        const { status, httpStatus, response, error } = await runExternalManagedCronJobNow({
          externalAppId: 'fixture', jobKey: 'fixture-job', wsId: 'fixture-workspace',
        });
        return { status, httpStatus, response, error };
      },
      async zalo() {
        const bytes = await fetchZaloPersonalAttachment({
          url: origin + '/zalo', userAgent: 'fixture-zalo-agent',
        });
        return bytes.toString();
      },
      ${
        app === 'web'
          ? `async asset() {
        const { buffer, contentType, finalUrl } = await fetchManagedAsset(origin + '/asset');
        return { bytes: [...buffer], contentType, url: finalUrl.href };
      },`
          : ''
      }
      async helper() {
        const { bytes, finalUrl } = await helper('/helper');
        return { text: new TextDecoder().decode(bytes), url: finalUrl.href };
      },
      oversize: () => helper('/helper-final', { maxBytes: 2 }),
      forbidden: () => helper('/forbidden'),
      redirectLimit: () => helper('/helper', { maxRedirects: 0 }),
      status: () => helper('/bad-status'),
    };
    export default {
      async fetch(request) {
        try {
          const probe = new URL(request.url).pathname.slice(1);
          return Response.json({ value: await probes[probe]() });
        } catch (error) {
          return Response.json({
            error: error.message,
            cause: error.cause?.code ?? error.cause?.message,
          });
        }
      },
    };
  `;
}

function fixtureResponse(request, seen) {
  const url = new URL(request.url);
  seen.push(url.pathname);
  if (url.origin !== origin)
    throw new Error(`Unexpected egress to ${url.origin}`);
  switch (url.pathname) {
    case '/external':
      return new Response('external');
    case '/platform-redirect':
      return new Response(null, {
        status: 302,
        headers: { location: 'https://Calendar.Tuturuuu.com./calendar' },
      });
    case '/preview':
      expect(request.headers.get('user-agent')).toBe(
        'Tuturuuu-Chat-LinkPreview/1.0'
      );
      return new Response('redirect body', {
        status: 302,
        headers: { location: '/preview-final#ignored' },
      });
    case '/preview-final':
      return new Response('<title>Worker preview</title>', {
        headers: { 'content-type': 'text/html' },
      });
    case '/cron':
      expect(request.method).toBe('POST');
      return new Response('worker cron');
    case '/asset':
      expect(request.headers.get('accept')).toBe(
        'image/*,audio/*,video/*,application/octet-stream'
      );
      return new Response('redirect body', {
        status: 302,
        headers: { location: '/asset-final' },
      });
    case '/asset-final':
      return new Response(new Uint8Array([1, 2, 3]), {
        headers: { 'content-type': 'image/png' },
      });
    case '/zalo':
      expect(request.headers.get('user-agent')).toBe('fixture-zalo-agent');
      return new Response('zalo');
    case '/helper':
      return new Response('redirect body', {
        status: 302,
        headers: { location: '/helper-final' },
      });
    case '/helper-final':
      return new Response('bounded');
    case '/forbidden':
      return new Response('redirect body', {
        status: 302,
        headers: { location: 'http://127.0.0.1/' },
      });
    case '/bad-status':
      return new Response('failure body', { status: 403 });
    default:
      throw new Error(`Unexpected egress to ${url.pathname}`);
  }
}

test.each(platforms)(
  '%s public fetchers run in workerd',
  async (app, date, configPath) => {
    const config = readFileSync(resolve(repo, configPath), 'utf8');
    expect(config).toMatch(
      new RegExp(`compatibility(?:_date|Date):\\s*'${date}'`)
    );
    for (const flag of compatibilityFlags)
      expect(config).toContain(`'${flag}'`);

    const {
      outputFiles: [bundle],
    } = await build({
      absWorkingDir: repo,
      stdin: { contents: workerEntry(app), resolveDir: repo },
      bundle: true,
      write: false,
      platform: 'node',
      conditions: ['workerd', 'worker'],
      format: 'esm',
      banner: {
        js: "import { createRequire } from 'node:module'; const require = createRequire('/public-fetch.mjs');",
      },
      plugins: [fixturePlugin],
    });

    const outbound = [];
    const mf = new Miniflare({
      host: '127.0.0.1',
      port: 0,
      workers: [
        {
          config: {
            name: 'public-fetch-regression',
            compatibilityDate: date,
            compatibilityFlags,
            manifest: {
              modulesRoot: repo,
              mainModule: 'public-fetch.mjs',
              modules: {
                'public-fetch.mjs': { type: 'esm', contents: bundle.text },
              },
            },
          },
          dev: {
            outboundService: {
              type: 'fetcher',
              handler: (request) => fixtureResponse(request, outbound),
            },
          },
        },
      ],
    });

    try {
      const expected = {
        external: { value: 'external' },
        externalMirror: { value: 8 },
        platformPreview: { error: 'preview_url_host_forbidden' },
        preview: {
          value: { title: 'Worker preview', url: origin + '/preview-final' },
        },
        cron: {
          value: {
            status: 'success',
            httpStatus: 200,
            response: 'worker cron',
            error: null,
          },
        },
        ...(app === 'web'
          ? {
              asset: {
                value: {
                  bytes: [1, 2, 3],
                  contentType: 'image/png',
                  url: origin + '/asset-final',
                },
              },
            }
          : {}),
        zalo: { value: 'zalo' },
        helper: { value: { text: 'bounded', url: origin + '/helper-final' } },
        oversize: { error: 'response_body_too_large' },
        forbidden: { error: 'blocked host' },
        redirectLimit: { error: 'public_fetch_redirect_limit' },
        status: { error: 'public_fetch_failed_403' },
      };
      for (const path of Object.keys(expected)) {
        const response = await mf.dispatchFetch(`http://localhost/${path}`);
        expect.soft(await response.json(), `/${path}`).toEqual(expected[path]);
      }
      expect(outbound.filter((path) => path === '/helper-final')).toHaveLength(
        2
      );
      expect(outbound).not.toContain('/');
      expect(outbound).not.toContain('/calendar');
    } finally {
      await mf.dispose();
    }
  },
  30_000
);
