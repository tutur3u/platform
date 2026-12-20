import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CANONICAL_MACHINE_PATH_PREFIXES,
  classifyMachinePath,
  isStrictDocumentNavigation,
} from '../../../packages/utils/src/one-origin-routing';
import { publicAssets as STOREFRONT_PUBLIC_ASSETS } from '../../storefront/src/start-bridge/public-assets.bridge.gen';
import {
  BEHAVIORAL_MACHINE_PROBES,
  BEHAVIORAL_NAV_PROBES,
  DOC_NAV,
  EXPECTED_STOREFRONT_MACHINE_PREFIXES,
  parseCommittedRedirectApps,
  readCommittedRedirectConfigJsonc,
  STOREFRONT_ALIAS_HOSTS,
  STOREFRONT_LABELS,
} from './storefront-redirect-probes.test-helpers';
import { APP_PUBLIC_ASSETS, MACHINE_PATH_PREFIXES } from './subdomain-redirect';

interface StorefrontBridgeWrapContext {
  request: Request;
  mounts?: unknown;
  publicAssets?: ReadonlySet<string>;
}

type BridgeWrapResponse = (
  response: Response,
  context: StorefrontBridgeWrapContext
) => Response | Promise<Response>;

interface StorefrontBridgeConfigLike {
  mounts?: unknown;
  wrapResponse?: BridgeWrapResponse;
}

interface StorefrontBridgeParityProbe {
  parityPassed: boolean;
  failedNav: string[];
  redirectedMachine: string[];
  totalMachineChecks: number;
}

const CANONICAL_REDIRECT_APP_LABEL = /^[a-z](?:[a-z0-9]|-(?=[a-z0-9]))*$/u;

async function loadStorefrontBridgeConfig(): Promise<StorefrontBridgeConfigLike> {
  const url = pathToFileURL(
    resolve(__dirname, '../../storefront/start-bridge.config.ts')
  ).href;
  const mod = (await import(/* @vite-ignore */ url)) as {
    default?: StorefrontBridgeConfigLike;
  };
  if (!mod.default) {
    throw new Error(
      'apps/storefront/start-bridge.config.ts has no default export'
    );
  }
  return mod.default;
}

async function probeStorefrontBridgeParity(
  wrapResponse: BridgeWrapResponse,
  mounts: unknown
): Promise<StorefrontBridgeParityProbe> {
  const failedNav: string[] = [];
  const redirectedMachine: string[] = [];
  let totalMachineChecks = 0;

  for (const host of STOREFRONT_ALIAS_HOSTS) {
    for (const navPath of BEHAVIORAL_NAV_PROBES) {
      const request = new Request(`https://${host}${navPath}`, {
        method: 'GET',
        headers: DOC_NAV,
      });
      const response = await wrapResponse(new Response('ok', { status: 200 }), {
        request,
        mounts,
        publicAssets: STOREFRONT_PUBLIC_ASSETS,
      });
      if (
        response.status !== 307 ||
        response.headers.get('location') !==
          `https://store.tuturuuu.com${navPath}`
      ) {
        failedNav.push(
          `${host}${navPath} -> status=${response.status} location=${response.headers.get('location')}`
        );
      }
    }

    for (const machinePath of BEHAVIORAL_MACHINE_PROBES) {
      totalMachineChecks += 1;
      const request = new Request(`https://${host}${machinePath}`, {
        method: 'GET',
        headers: DOC_NAV,
      });
      const response = await wrapResponse(new Response('ok', { status: 200 }), {
        request,
        mounts,
        publicAssets: STOREFRONT_PUBLIC_ASSETS,
      });
      if (
        (response.status >= 300 && response.status < 400) ||
        response.headers.get('location') !== null
      ) {
        redirectedMachine.push(`${host}${machinePath} -> ${response.status}`);
      }
    }

    totalMachineChecks += 1;
    const postReq = new Request(`https://${host}/demo`, {
      method: 'POST',
      headers: DOC_NAV,
      body: '{}',
    });
    const postRes = await wrapResponse(new Response('ok', { status: 200 }), {
      request: postReq,
      mounts,
      publicAssets: STOREFRONT_PUBLIC_ASSETS,
    });
    if (
      (postRes.status >= 300 && postRes.status < 400) ||
      postRes.headers.get('location') !== null
    ) {
      redirectedMachine.push(`POST ${host}/demo -> ${postRes.status}`);
    }
  }

  return {
    parityPassed: failedNav.length === 0 && redirectedMachine.length === 0,
    failedNav,
    redirectedMachine,
    totalMachineChecks,
  };
}

function assertStorefrontFullParity(probe: StorefrontBridgeParityProbe) {
  if (probe.failedNav.length > 0) {
    throw new Error(
      `Storefront alias wrapResponse failed to redirect document navigation (${probe.failedNav[0]})`
    );
  }
  if (probe.redirectedMachine.length > 0) {
    throw new Error(
      `Storefront alias wrapResponse redirected machine/non-nav requests (${probe.redirectedMachine.length}/${probe.totalMachineChecks}, e.g. ${probe.redirectedMachine[0]})`
    );
  }
}

function assertStorefrontActivationHold(
  redirectConfigJsonc: string,
  probe: StorefrontBridgeParityProbe
) {
  if (probe.failedNav.length > 0) {
    throw new Error(
      `Storefront alias wrapResponse failed to redirect document navigation (${probe.failedNav[0]})`
    );
  }
  const activeApps = parseCommittedRedirectApps(redirectConfigJsonc);
  for (const app of activeApps) {
    if (!CANONICAL_REDIRECT_APP_LABEL.test(app)) {
      throw new Error(
        `Noncanonical redirect app label ${JSON.stringify(app)} in redirect config`
      );
    }
  }
  const normalizedActiveApps = new Set(
    activeApps.map((entry) => entry.toLowerCase())
  );
  if (!probe.parityPassed) {
    for (const label of STOREFRONT_LABELS) {
      if (normalizedActiveApps.has(label)) {
        throw new Error(
          `Cannot activate ${label} in redirect config while Storefront alias wrapResponse redirects machine/non-nav requests (e.g. ${probe.redirectedMachine[0]})`
        );
      }
    }
    if (probe.redirectedMachine.length < probe.totalMachineChecks) {
      throw new Error(
        `Storefront alias wrapResponse has partial machine-path parity drift (${probe.redirectedMachine.length}/${probe.totalMachineChecks} failed, e.g. ${probe.redirectedMachine[0]})`
      );
    }
  }
}

function makeParityStorefrontWrap(
  prefixes: readonly string[],
  classifier: (pathname: string, list: readonly string[]) => boolean = (
    pathname,
    list
  ) =>
    classifyMachinePath(pathname, list, {
      publicAssets: STOREFRONT_PUBLIC_ASSETS,
    }).machine
): BridgeWrapResponse {
  const aliases = new Set<string>(STOREFRONT_ALIAS_HOSTS);
  return (response, { request }) => {
    const url = new URL(request.url);
    const shouldRedirect =
      aliases.has(url.hostname) &&
      isStrictDocumentNavigation(request) &&
      !classifier(url.pathname, prefixes);
    if (shouldRedirect) {
      const rawQuery = request.url.split('#', 1)[0]?.match(/\?.*$/u)?.[0] ?? '';
      return new Response(null, {
        status: 307,
        headers: {
          Location: `https://store.tuturuuu.com${url.pathname}${rawQuery}`,
        },
      });
    }
    return new Response(response.body, response);
  };
}

const COMMITTED_REDIRECT_CONFIG_JSONC = readCommittedRedirectConfigJsonc();

describe('Storefront activation hold and behavioral bridge parity', () => {
  it('enforces the Storefront activation hold using real JSONC parsing of the redirect config', async () => {
    const storefrontBridgeConfig = await loadStorefrontBridgeConfig();
    const wrapResponse = storefrontBridgeConfig.wrapResponse;
    expect(wrapResponse).toBeTypeOf('function');

    const realProbe = await probeStorefrontBridgeParity(
      wrapResponse!,
      storefrontBridgeConfig.mounts
    );
    const heldNonParityProbe: StorefrontBridgeParityProbe = {
      parityPassed: false,
      failedNav: [],
      redirectedMachine: ['stores.tuturuuu.com/api -> 307'],
      totalMachineChecks: 1,
    };

    expect(realProbe.parityPassed).toBe(true);
    expect(() =>
      assertStorefrontActivationHold(COMMITTED_REDIRECT_CONFIG_JSONC, realProbe)
    ).not.toThrow();
    const committedApps = parseCommittedRedirectApps(
      COMMITTED_REDIRECT_CONFIG_JSONC
    );
    for (const label of STOREFRONT_LABELS) {
      expect(committedApps).not.toContain(label);
    }

    for (const label of STOREFRONT_LABELS) {
      const maskedLineCommentJsonc = `{
        // "SUBDOMAIN_REDIRECT_APPS": ""
        "vars": {
          // "SUBDOMAIN_REDIRECT_APPS": "",
          "SUBDOMAIN_REDIRECT_APPS": "apps,mail,${label}",
        },
      }`;
      expect(parseCommittedRedirectApps(maskedLineCommentJsonc)).toEqual([
        'apps',
        'mail',
        label,
      ]);

      const maskedBlockCommentJsonc = `{
        "vars": {
          /* "SUBDOMAIN_REDIRECT_APPS": "", */
          "SUBDOMAIN_REDIRECT_APPS": "apps,${label}",
        },
      }`;
      expect(parseCommittedRedirectApps(maskedBlockCommentJsonc)).toEqual([
        'apps',
        label,
      ]);

      expect(() =>
        assertStorefrontActivationHold(
          maskedLineCommentJsonc,
          heldNonParityProbe
        )
      ).toThrow(new RegExp(`Cannot activate ${label}`, 'u'));
      expect(() =>
        assertStorefrontActivationHold(
          maskedBlockCommentJsonc,
          heldNonParityProbe
        )
      ).toThrow(new RegExp(`Cannot activate ${label}`, 'u'));
    }

    const mixedCaseJsonc = `{
      "vars": {
        "SUBDOMAIN_REDIRECT_APPS": "apps,StOrEs",
      },
    }`;
    expect(() =>
      assertStorefrontActivationHold(mixedCaseJsonc, realProbe)
    ).toThrow(/Noncanonical redirect app label "StOrEs"/u);

    expect(() =>
      parseCommittedRedirectApps(
        '{ "vars": { "SUBDOMAIN_REDIRECT_APPS": "" } } junk'
      )
    ).toThrow(/Invalid JSONC/u);
    expect(() =>
      parseCommittedRedirectApps(
        '{ "vars": { "SUBDOMAIN_REDIRECT_APPS": "", "SUBDOMAIN_REDIRECT_APPS": "stores" } }'
      )
    ).toThrow(/Duplicate key/u);
  });

  it('verifies real Storefront bridge behavior and behavioral parity mutants across all prefixes, case and encoded variants', async () => {
    expect(MACHINE_PATH_PREFIXES).toBe(CANONICAL_MACHINE_PATH_PREFIXES);
    expect([...CANONICAL_MACHINE_PATH_PREFIXES].sort()).toEqual(
      [...EXPECTED_STOREFRONT_MACHINE_PREFIXES].sort()
    );
    expect(APP_PUBLIC_ASSETS.get('storefront')).toBe(STOREFRONT_PUBLIC_ASSETS);
    expect([...STOREFRONT_PUBLIC_ASSETS]).toContain('/robots.txt');

    const storefrontBridgeConfig = await loadStorefrontBridgeConfig();
    const wrapResponse = storefrontBridgeConfig.wrapResponse;
    expect(wrapResponse).toBeTypeOf('function');

    const realProbe = await probeStorefrontBridgeParity(
      wrapResponse!,
      storefrontBridgeConfig.mounts
    );
    expect(realProbe.parityPassed).toBe(true);
    expect(() => assertStorefrontFullParity(realProbe)).not.toThrow();
    const committedApps = parseCommittedRedirectApps(
      COMMITTED_REDIRECT_CONFIG_JSONC
    );
    for (const label of STOREFRONT_LABELS) {
      expect(committedApps).not.toContain(label);
    }

    const fullParityProbe = await probeStorefrontBridgeParity(
      makeParityStorefrontWrap(CANONICAL_MACHINE_PATH_PREFIXES),
      storefrontBridgeConfig.mounts
    );
    expect(fullParityProbe.parityPassed).toBe(true);
    expect(() => assertStorefrontFullParity(fullParityProbe)).not.toThrow();
    expect(() =>
      assertStorefrontActivationHold(
        `{ "vars": { "SUBDOMAIN_REDIRECT_APPS": "${STOREFRONT_LABELS.join(',')}" } }`,
        fullParityProbe
      )
    ).not.toThrow();

    const droppedPrefixProbe = await probeStorefrontBridgeParity(
      makeParityStorefrontWrap(
        CANONICAL_MACHINE_PATH_PREFIXES.filter((p) => p !== '/sitemap.xml')
      ),
      storefrontBridgeConfig.mounts
    );
    expect(droppedPrefixProbe.parityPassed).toBe(false);
    expect(() => assertStorefrontFullParity(droppedPrefixProbe)).toThrow(
      /redirected machine\/non-nav requests/u
    );
    expect(() =>
      assertStorefrontActivationHold(
        '{ "vars": { "SUBDOMAIN_REDIRECT_APPS": "store" } }',
        droppedPrefixProbe
      )
    ).toThrow(/Cannot activate store/u);
    expect(() =>
      assertStorefrontActivationHold(
        '{ "vars": { "SUBDOMAIN_REDIRECT_APPS": "" } }',
        droppedPrefixProbe
      )
    ).toThrow(/partial machine-path parity drift/u);

    const stubbedFalseProbe = await probeStorefrontBridgeParity(
      makeParityStorefrontWrap(CANONICAL_MACHINE_PATH_PREFIXES, () => false),
      storefrontBridgeConfig.mounts
    );
    expect(stubbedFalseProbe.parityPassed).toBe(false);
    expect(() => assertStorefrontFullParity(stubbedFalseProbe)).toThrow(
      /redirected machine\/non-nav requests/u
    );
    expect(() =>
      assertStorefrontActivationHold(
        '{ "vars": { "SUBDOMAIN_REDIRECT_APPS": "store" } }',
        stubbedFalseProbe
      )
    ).toThrow(/Cannot activate store/u);

    const noNavRedirectWrap: BridgeWrapResponse = (response) =>
      new Response(response.body, response);
    const noNavProbe = await probeStorefrontBridgeParity(
      noNavRedirectWrap,
      storefrontBridgeConfig.mounts
    );
    expect(() => assertStorefrontFullParity(noNavProbe)).toThrow(
      /failed to redirect document navigation/u
    );
    expect(() =>
      assertStorefrontActivationHold(
        '{ "vars": { "SUBDOMAIN_REDIRECT_APPS": "" } }',
        noNavProbe
      )
    ).toThrow(/failed to redirect document navigation/u);
  });
});
