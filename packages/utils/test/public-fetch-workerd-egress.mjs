import { Response } from 'miniflare';
import { expect } from 'vitest';

export const host = 'fixture.example.com';
export const origin = `https://${host}`;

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

export const fixturePlugin = {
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

export const validationErrors = {
  scheme: 'bad scheme',
  credentials: 'bad credentials',
  port: 'bad port',
  host: 'blocked host',
  dns: 'blocked DNS',
};
export const ipOptionsCases = [
  ['mappedPublicDefault', '::ffff:8.8.8.8', {}, false],
  [
    'mappedPublicAllowed',
    '::ffff:8.8.8.8',
    { allowMappedPublicIpv4: true },
    true,
  ],
  [
    'mappedPrivateDenied',
    '::ffff:10.0.0.1',
    { allowMappedPublicIpv4: true },
    false,
  ],
  ['nat64PublicDefault', '64:ff9b::8.8.8.8', {}, false],
  [
    'nat64PublicAllowed',
    '64:ff9b::8.8.8.8',
    { allowNat64PublicIpv4: true },
    true,
  ],
  [
    'nat64PrivateDenied',
    '64:ff9b::10.0.0.1',
    { allowNat64PublicIpv4: true },
    false,
  ],
];

export const aliasCases = [
  ['publicAlias', 'public-alias.example.com', true, true],
  ['workspaceAlias', 'workspace-alias.example.com', true, true],
  ['pagesAlias', 'pages-alias.example.com', true, true],
  ['workersAlias', 'workers-alias.example.com', true, true],
  ['localAliasBlocked', 'local-alias.example.com', false, false],
];

const dnsAliasTargets = {
  A: {
    'local-alias.example.com': ['LocalHost.'],
    'public-alias.example.com': ['ttr.gg.example.com.'],
  },
  AAAA: {
    'workspace-alias.example.com': ['edge.example.com.', 'SaaS.TtR.gG.'],
    'pages-alias.example.com': ['site.pages.dev.'],
    'workers-alias.example.com': ['site.other-account.workers.dev.'],
  },
};

export async function fixtureResponse(request, seen) {
  const url = new URL(request.url);
  if (url.origin === 'https://cloudflare-dns.com') {
    expect(url.pathname).toBe('/dns-query');
    expect(request.headers.get('accept')).toBe('application/dns-json');
    const name = url.searchParams.get('name');
    const type = url.searchParams.get('type');
    expect(['A', 'AAAA']).toContain(type);
    seen.push(`${name}:${type}`);
    if (name === 'dns-failure.example.com')
      return new Response(null, { status: 502 });
    if (
      name === 'empty-dns.example.com' ||
      (name === 'openlibrary.org' && type === 'A')
    )
      return Response.json({ Status: 0, TC: false });
    const ipv4 = type === 'A';
    const data = ipv4
      ? '93.184.216.34'
      : name === 'private-dns.example.com' || name === 'arxiv.org'
        ? 'fd00::1'
        : name === 'invalid-dns.example.com'
          ? 'malformed'
          : '2606:4700:4700::1111';
    const aliases = dnsAliasTargets[type][name] ?? [];
    return Response.json({
      Status: 0,
      TC: false,
      Answer: [
        ...(dnsAliasTargets[type][name] ?? []).map((data) => ({
          type: 5,
          data,
        })),
        { type: ipv4 ? 1 : 28, data },
      ],
    });
  }
  seen.push(url.pathname);
  if (url.origin === 'https://tuturuuu.com') {
    if (url.pathname === '/pricing-redirect')
      return Response.redirect('https://calendar.tuturuuu.com/calendar');
    if (url.pathname === '/pricing')
      return new Response('<title>Pricing</title>', {
        headers: { 'content-type': 'text/html' },
      });
  }
  if (
    url.origin === 'https://redirect.example.com' &&
    url.pathname === '/header-final'
  ) {
    for (const name of ['authorization', 'cookie', 'proxy-authorization'])
      expect(request.headers.has(name)).toBe(false);
    return new Response(request.headers.get('x-test'));
  }
  if (
    url.origin === 'https://api.crossref.org' &&
    url.pathname === '/works/fixture'
  ) {
    expect(request.headers.get('accept')).toBe('application/json');
    expect(request.headers.get('user-agent')).toBe('Tuturuuu-Cite/1.0');
    return Response.json({ fixture: true });
  }
  if (url.origin !== origin)
    throw new Error(`Unexpected egress to ${url.origin}`);
  switch (url.pathname) {
    case '/control':
      expect(request.method).toBe('POST');
      expect(request.headers.get('x-control-signature')).toBe(
        'fixture-signature'
      );
      expect(await request.text()).toBe('signed payload');
      return new Response('control response', { status: 202 });
    case '/control-redirect':
      return Response.redirect(origin + '/must-not-fetch');
    case '/control-oversize':
      return new Response(new Uint8Array(1024 * 1024 + 1));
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
    case '/header-redirect':
      expect(request.headers.get('authorization')).toBe('Bearer fixture');
      expect(request.headers.get('cookie')).toBe('session=fixture');
      expect(request.headers.get('proxy-authorization')).toBe('Basic fixture');
      return new Response(null, {
        status: 302,
        headers: { location: 'https://redirect.example.com/header-final' },
      });
    case '/helper':
      return new Response('redirect body', {
        status: 302,
        headers: { location: '/helper-final' },
      });
    case '/helper-final':
      return new Response('bounded');
    case '/private-dns-redirect':
    case '/empty-dns-redirect':
    case '/invalid-dns-redirect':
    case '/dns-failure-redirect':
      return new Response(null, {
        status: 302,
        headers: {
          location: `https://${url.pathname.slice(1, -9)}.example.com/must-not-fetch`,
        },
      });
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
