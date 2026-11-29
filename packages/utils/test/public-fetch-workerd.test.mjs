// @vitest-environment node

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { expect, test } from 'vitest';
import { productionServingTopology } from '../../../tuturuuu.ci.ts';
import { resolvePublicFetchDestination } from '../src/public-fetch/destination';
import {
  aliasCases,
  fixturePlugin,
  fixtureResponse,
  ipOptionsCases,
  origin,
  validationErrors,
} from './public-fetch-workerd-egress.mjs';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const compatibilityFlags = ['nodejs_compat', 'global_fetch_strictly_public'];
const platformHosts = [
  'ttr.gg',
  'app.ttr.gg',
  'nova.ai.vn',
  'tutur3u.com',
  'app.tutur3u.com',
  'tuturuu.com',
  'app.tuturuuu.vn',
  'app.tuturuuu.dev',
  'tuturuuu-roadmap.tuturuuu-e89.workers.dev',
  ...Object.values(productionServingTopology).flatMap(
    ({ customDomains, routes }) => [
      ...customDomains,
      ...routes.map((route) => route.replace(/^\*\./u, '').split('/')[0]),
    ]
  ),
];
const platforms = [
  ['admin', '2026-10-12', 'apps/admin/void.config.ts'],
  ['web', '2026-11-21', 'apps/web/cloudflare.config.ts'],
];

test.each(ipOptionsCases)(
  'Node validates resolved IP options for %s',
  async (_name, address, resolvedIpOptions, allowed) => {
    const records = [{ address, family: 6 }];
    const result = resolvePublicFetchDestination(
      new URL(origin),
      { errors: validationErrors, resolvedIpOptions },
      { resolveHost: async () => records, signal: AbortSignal.timeout(3500) }
    );
    if (allowed) await expect(result).resolves.toEqual(records);
    else await expect(result).rejects.toThrow(validationErrors.dns);
  }
);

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
    ${
      app === 'web'
        ? `
      import { assertSafeExternalChatUrl, safeExternalChatFetch } from '${lib}/external-chat/safe-control-request';
      import { fetchMetadataText } from '${lib}/cite/metadata-network';
    `
        : ''
    }
    import { resolvePublicFetchDestination } from './packages/utils/src/public-fetch/destination';
    const origin = '${origin}';
    const errors = ${JSON.stringify(validationErrors)};
    const helper = (path, overrides) => fetchPublicUrl(origin + path, {
      validation: { errors },
      headers: {}, maxRedirects: 1, maxBytes: 8, timeoutMs: 3500, ...overrides,
    });
    const probes = {
      ...Object.fromEntries(${JSON.stringify(aliasCases)}.map(([name, host, blockPlatformHosts]) =>
        [name, async () => (await resolvePublicFetchDestination(
          new URL('https://' + host), { errors, blockPlatformHosts },
          { signal: AbortSignal.timeout(3500) }
        )).length]
      )),
      ...Object.fromEntries(${JSON.stringify(ipOptionsCases)}.map(([name, address, resolvedIpOptions]) =>
        [name, () => resolvePublicFetchDestination(
          new URL(origin),
          { errors, resolvedIpOptions },
          {
            resolveWorkerHost: async () => [{ address, family: 6 }],
            signal: AbortSignal.timeout(3500),
          }
        )]
      )),
      ${
        app === 'web'
          ? `
        async control() {
          const response = await safeExternalChatFetch(origin + '/control', {
            method: 'POST', body: 'signed payload',
            headers: { 'x-control-signature': 'fixture-signature' },
            signal: AbortSignal.timeout(3500),
          });
          return { body: await response.text(), status: response.status };
        },
        controlRedirect: () => safeExternalChatFetch(origin + '/control-redirect'),
        controlOversize: () => safeExternalChatFetch(origin + '/control-oversize'),
        controlValidation: async () => (await assertSafeExternalChatUrl(origin)).href,
        cite: () => fetchMetadataText(new URL('https://api.crossref.org/works/fixture'), 'json'),
        citeOnlyIpv6: () => fetchMetadataText(new URL('https://openlibrary.org/must-not-fetch'), 'json'),
        citePrivateIpv6: () => fetchMetadataText(new URL('https://arxiv.org/must-not-fetch'), 'html'),
        citeUnlisted: () => fetchMetadataText(new URL(origin + '/must-not-fetch'), 'json'),
      `
          : ''
      }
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
      ...Object.fromEntries(${JSON.stringify(platformHosts)}.map((host) =>
        [host, () => resolvePublicFetchDestination(
          new URL('https://' + host), { errors, blockPlatformHosts: true },
          { signal: AbortSignal.timeout(3500) }
        )]
      )),
      thirdPartyPages: async () => (await resolvePublicFetchDestination(
        new URL('https://fixture.pages.dev'), { errors, blockPlatformHosts: true },
        { signal: AbortSignal.timeout(3500) }
      )).length,
      async previewPricing() {
        const { title, url } = await fetchChatLinkPreview('https://tuturuuu.com/pricing');
        return { title, url };
      },
      pricingRedirect: () => fetchChatLinkPreview('https://tuturuuu.com/pricing-redirect'),
      externalPlatform: () => readAttachmentBytes({ url: 'https://tuturuuu.com/must-not-fetch' }),
      zaloPlatform: () => fetchZaloPersonalAttachment({
        url: 'https://tuturuuu.com/must-not-fetch', userAgent: 'fixture-zalo-agent',
      }),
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
          ? `assetPlatform: () => fetchManagedAsset('https://tuturuuu.com/must-not-fetch'),
      async asset() {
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
      literal: () => fetchPublicUrl('https://8.8.8.8/', {
        validation: { errors: { host: 'blocked host' } },
        headers: {}, maxRedirects: 0, maxBytes: 8, timeoutMs: 3500,
      }),
      async redirectHeaders() {
        const { bytes } = await helper('/header-redirect', {
          headers: {
            Authorization: 'Bearer fixture', Cookie: 'session=fixture',
            'Proxy-Authorization': 'Basic fixture', 'X-Test': 'retained',
          },
        });
        return new TextDecoder().decode(bytes);
      },
      privateDns: () => helper('/private-dns-redirect'),
      emptyDns: () => helper('/empty-dns-redirect'),
      malformedDns: () => helper('/invalid-dns-redirect'),
      dnsFailure: () => helper('/dns-failure-redirect'),
      dnsDeadline: async () => {
        try {
          await helper('/must-not-fetch', {
            timeoutMs: 25,
            dependencies: { resolveWorkerHost: () => new Promise(() => {}) },
          });
        } catch (error) {
          return error.name;
        }
      },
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
        ...Object.fromEntries(
          aliasCases.map(([name, , , allowed]) => [
            name,
            allowed
              ? { value: 2 }
              : { error: validationErrors.dns, cause: 'Blocked DNS alias' },
          ])
        ),
        ...Object.fromEntries(
          ipOptionsCases.map(([name, address, , allowed]) => [
            name,
            allowed
              ? { value: [{ address, family: 6 }] }
              : { error: validationErrors.dns },
          ])
        ),
        external: { value: 'external' },
        externalMirror: { value: 8 },
        ...Object.fromEntries(
          platformHosts.map((host) => [host, { error: validationErrors.host }])
        ),
        thirdPartyPages: { value: 2 },
        previewPricing: {
          value: { title: 'Pricing', url: 'https://tuturuuu.com/pricing' },
        },
        pricingRedirect: { error: 'preview_url_host_forbidden' },
        externalPlatform: { error: 'external_attachment_url_forbidden' },
        zaloPlatform: { error: 'zalo_personal_media_url_forbidden' },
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
              control: { value: { body: 'control response', status: 202 } },
              controlRedirect: {
                error: 'fetch failed',
                cause: 'unexpected redirect',
              },
              controlOversize: {
                error: 'External chat control response is too large',
              },
              controlValidation: { value: origin + '/' },
              cite: { value: '{"fixture":true}' },
              citeOnlyIpv6: { error: 'UPSTREAM_ERROR' },
              citePrivateIpv6: { error: 'UPSTREAM_ERROR' },
              citeUnlisted: { error: 'INVALID_INPUT' },
              assetPlatform: {
                error: 'Asset source resolves to a private or reserved address',
              },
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
        literal: { error: 'blocked host' },
        redirectHeaders: { value: 'retained' },
        privateDns: { error: 'blocked DNS' },
        emptyDns: { error: 'blocked DNS' },
        malformedDns: { error: 'blocked DNS' },
        dnsFailure: { error: 'blocked DNS', cause: 'DNS query failed' },
        dnsDeadline: { value: 'TimeoutError' },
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
      expect(outbound).not.toContain('/must-not-fetch');
      for (const host of platformHosts) {
        expect(outbound).not.toContain(host + ':A');
        expect(outbound).not.toContain(host + ':AAAA');
      }
      expect(outbound).toEqual(
        expect.arrayContaining(
          ['A', 'AAAA'].map((type) => 'private-dns.example.com:' + type)
        )
      );
    } finally {
      await mf.dispose();
    }
  },
  30_000
);
