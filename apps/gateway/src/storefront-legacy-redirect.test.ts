import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  CANONICAL_MACHINE_PATH_PREFIXES,
  classifyMachinePath,
  isStrictDocumentNavigation,
  STRICT_NAVIGATION_VARY_HEADER,
} from '../../../packages/utils/src/one-origin-routing';
import { publicAssets as STOREFRONT_PUBLIC_ASSETS } from '../../storefront/src/start-bridge/public-assets.bridge.gen';
import {
  APP_PUBLIC_ASSETS,
  classifySubdomainMachinePath,
  handleSubdomainRedirect,
  MACHINE_PATH_PREFIXES,
} from './subdomain-redirect';

interface JsoncParseError {
  error: number;
  offset: number;
  length: number;
}

interface JsoncTreeNode {
  type: string;
  value?: unknown;
  children?: JsoncTreeNode[];
}

interface JsoncParserApi {
  parse: (
    text: string,
    errors?: JsoncParseError[],
    options?: {
      disallowComments?: boolean;
      allowTrailingComma?: boolean;
      allowEmptyContent?: boolean;
    }
  ) => unknown;
  parseTree: (
    text: string,
    errors?: JsoncParseError[],
    options?: {
      disallowComments?: boolean;
      allowTrailingComma?: boolean;
      allowEmptyContent?: boolean;
    }
  ) => JsoncTreeNode | undefined;
}

const rootRequire = createRequire(resolve(__dirname, '../../../package.json'));
const wranglerPkgPath = realpathSync(
  rootRequire.resolve('wrangler/package.json')
);
const jsoncParser = createRequire(wranglerPkgPath)(
  'jsonc-parser'
) as JsoncParserApi;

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

const DOC_NAV = {
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};

const STOREFRONT_LABELS = [
  'store',
  'stores',
  'storefronts',
  'storefront',
] as const;

const STOREFRONT_ALIAS_HOSTS = [
  'storefront.tuturuuu.com',
  'stores.tuturuuu.com',
  'storefronts.tuturuuu.com',
] as const;

const EXPECTED_STOREFRONT_MACHINE_PREFIXES = [
  '/api',
  '/assets',
  '/.well-known',
  '/_fn',
  '/_serverFn',
  '/_next',
  '/_rum',
  '/auth',
  '/verify-token',
  '/apple-app-site-association',
  '/media',
  '/robots.txt',
  '/sitemap.xml',
  '/favicon.ico',
  '/serwist',
  '/offline.html',
  '/site.webmanifest',
] as const;

function mixCasePrefix(prefix: string): string {
  let flipped = false;
  let out = '';
  for (const ch of prefix) {
    if (!flipped && /[a-z]/iu.test(ch)) {
      out += ch.toUpperCase();
      flipped = true;
    } else {
      out += ch.toLowerCase();
    }
  }
  return out;
}

function encodeFirstAlpha(prefix: string): string {
  const idx = prefix.search(/[a-z]/iu);
  if (idx < 0) {
    throw new Error(`Prefix has no ASCII letter to encode: ${prefix}`);
  }
  const hex = prefix.charCodeAt(idx).toString(16).padStart(2, '0');
  return `${prefix.slice(0, idx)}%${hex}${prefix.slice(idx + 1)}`;
}

function buildPerPrefixMachineProbes(prefixes: readonly string[]): string[] {
  const probes: string[] = [];
  for (const prefix of prefixes) {
    probes.push(
      prefix,
      `${prefix}/nested`,
      `/en${prefix}/nested`,
      `/vi${prefix}/nested`,
      prefix.toUpperCase(),
      `${mixCasePrefix(prefix)}/x`,
      encodeFirstAlpha(prefix),
      `${prefix}%2fx`
    );
  }
  return probes;
}

const PER_PREFIX_MACHINE_PROBES = buildPerPrefixMachineProbes(
  EXPECTED_STOREFRONT_MACHINE_PREFIXES
);

const EXTRA_MACHINE_PROBES = [
  '/api/build-info',
  '/en/api/build-info',
  '/vi/api/build-info',
  '//api/build-info',
  '/EN/API/build-info',
  '/api.',
  '/en/api.',
  '/%2561pi/build-info',
  '/api%5Cbuild-info',
  '/api%252Fbuild-info',
  '/api%00',
  '/%2Fapi',
  '/%5Cevil.com',
  '/en/robots.txt',
  '/vi/robots.txt',
] as const;

const BEHAVIORAL_MACHINE_PROBES = [
  ...PER_PREFIX_MACHINE_PROBES,
  ...EXTRA_MACHINE_PROBES,
] as const;

const BEHAVIORAL_NAV_PROBES = ['/demo', '/en/demo', '/vi/demo'] as const;

function assertNoDuplicateObjectKeys(
  node: JsoncTreeNode | undefined,
  label: string
) {
  if (!node || node.type !== 'object' || !Array.isArray(node.children)) {
    throw new Error(`Expected JSONC object for ${label}`);
  }
  const seen = new Set<string>();
  for (const prop of node.children) {
    if (prop.type !== 'property' || !Array.isArray(prop.children)) continue;
    const keyNode = prop.children[0];
    if (typeof keyNode?.value !== 'string') continue;
    if (seen.has(keyNode.value)) {
      throw new Error(
        `Duplicate key ${JSON.stringify(keyNode.value)} in ${label}`
      );
    }
    seen.add(keyNode.value);
  }
}

/**
 * Parses `SUBDOMAIN_REDIRECT_APPS` from `wrangler.subdomain-redirect.jsonc`
 * using the repository's real `jsonc-parser` (never regex or comment stripping),
 * rejecting parse errors, trailing garbage, and duplicate keys.
 */
function parseCommittedRedirectApps(jsonc: string): string[] {
  const options = {
    allowTrailingComma: true,
    disallowComments: false,
    allowEmptyContent: false,
  };
  const parseErrors: JsoncParseError[] = [];
  const parsed = jsoncParser.parse(jsonc, parseErrors, options);
  if (parseErrors.length > 0) {
    throw new Error(
      `Invalid JSONC in wrangler.subdomain-redirect.jsonc (${parseErrors.length} parse error(s))`
    );
  }
  const treeErrors: JsoncParseError[] = [];
  const rootTree = jsoncParser.parseTree(jsonc, treeErrors, options);
  if (treeErrors.length > 0 || !rootTree) {
    throw new Error(
      'Unable to parse JSONC tree for wrangler.subdomain-redirect.jsonc'
    );
  }
  assertNoDuplicateObjectKeys(rootTree, 'wrangler.subdomain-redirect.jsonc');
  const varsProp = rootTree.children?.find(
    (child) =>
      child.type === 'property' && child.children?.[0]?.value === 'vars'
  );
  if (varsProp?.children?.[1]) {
    assertNoDuplicateObjectKeys(
      varsProp.children[1],
      'wrangler.subdomain-redirect.jsonc vars'
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(
      'Expected root object in wrangler.subdomain-redirect.jsonc'
    );
  }
  const vars = (parsed as { vars?: unknown }).vars;
  if (!vars || typeof vars !== 'object' || Array.isArray(vars)) {
    throw new Error('Missing vars object in wrangler.subdomain-redirect.jsonc');
  }
  const rawApps = (vars as { SUBDOMAIN_REDIRECT_APPS?: unknown })
    .SUBDOMAIN_REDIRECT_APPS;
  if (typeof rawApps !== 'string') {
    throw new Error(
      'Missing or non-string vars.SUBDOMAIN_REDIRECT_APPS in wrangler.subdomain-redirect.jsonc'
    );
  }
  return rawApps
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/**
 * Executes Storefront's `wrapResponse` hook across all alias hosts for document
 * navigations, every canonical machine-path prefix (exact, nested, localized,
 * case variants, and percent-encoded variants), and POST requests.
 */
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

/** Strict parity assertion: zero failed navigations and zero redirected machine/non-nav probes. */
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

/**
 * Independent activation hold assertion: parses `wrangler.subdomain-redirect.jsonc`
 * with real JSONC and forbids any Storefront label from appearing in
 * `SUBDOMAIN_REDIRECT_APPS` unless Storefront alias parity holds completely.
 * Also fails closed on partial machine-path drift even before activation.
 */
const CANONICAL_REDIRECT_APP_LABEL = /^[a-z](?:[a-z0-9]|-(?=[a-z0-9]))*$/u;

function assertStorefrontActivationHold(
  wranglerJsonc: string,
  probe: StorefrontBridgeParityProbe
) {
  if (probe.failedNav.length > 0) {
    throw new Error(
      `Storefront alias wrapResponse failed to redirect document navigation (${probe.failedNav[0]})`
    );
  }
  const activeApps = parseCommittedRedirectApps(wranglerJsonc);
  for (const app of activeApps) {
    if (!CANONICAL_REDIRECT_APP_LABEL.test(app)) {
      throw new Error(
        `Noncanonical redirect app label ${JSON.stringify(app)} in wrangler.subdomain-redirect.jsonc`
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
          `Cannot activate ${label} in wrangler.subdomain-redirect.jsonc while Storefront alias wrapResponse redirects machine/non-nav requests (e.g. ${probe.redirectedMachine[0]})`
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

function setup(
  label: string,
  status: string | undefined = '307',
  upstream?: (request: Request) => Promise<Response>,
  redirectApps: string = label
) {
  const fetch = vi.fn(
    upstream ??
      (async (request: Request) =>
        new Response(
          `upstream ${label} ${request.method} ${new URL(request.url).pathname}`,
          { status: 200 }
        ))
  );
  const key = label.toUpperCase();
  return {
    fetch,
    env: {
      SUBDOMAIN_REDIRECT_APPS: redirectApps,
      [`APP_${key}`]: { fetch },
      ...(status === undefined
        ? {}
        : { [`${key}_LEGACY_REDIRECT_STATUS`]: status }),
    },
  };
}

const COMMITTED_WRANGLER_JSONC = readFileSync(
  resolve(__dirname, '../wrangler.subdomain-redirect.jsonc'),
  'utf8'
);

describe('Storefront legacy redirect declarations and behavioral machine-path parity', () => {
  it.each(STOREFRONT_LABELS)(
    'declares apps/gateway/redirect-apps/%s.json at 307 with alias parity activation prerequisite',
    (label) => {
      const declaration = JSON.parse(
        readFileSync(
          resolve(__dirname, `../redirect-apps/${label}.json`),
          'utf8'
        )
      );
      expect(declaration.service).toBe('tuturuuu-storefront');
      expect(declaration.status).toBe('307');
      expect(declaration.notes).toContain(
        'Activation prerequisite: Storefront alias wrapResponse must gate on isStrictDocumentNavigation and classifyMachinePath'
      );
    }
  );

  it('enforces the Storefront activation hold using real JSONC parsing of wrangler.subdomain-redirect.jsonc', async () => {
    const storefrontBridgeConfig = await loadStorefrontBridgeConfig();
    const wrapResponse = storefrontBridgeConfig.wrapResponse;
    expect(wrapResponse).toBeTypeOf('function');

    const realProbe = await probeStorefrontBridgeParity(
      wrapResponse!,
      storefrontBridgeConfig.mounts
    );

    // Independent activation hold against the real committed wrangler.subdomain-redirect.jsonc.
    expect(() =>
      assertStorefrontActivationHold(COMMITTED_WRANGLER_JSONC, realProbe)
    ).not.toThrow();

    // A commented empty allowlist MUST NEVER mask an active Storefront label.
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

      if (!realProbe.parityPassed) {
        expect(() =>
          assertStorefrontActivationHold(maskedLineCommentJsonc, realProbe)
        ).toThrow(new RegExp(`Cannot activate ${label}`, 'u'));
        expect(() =>
          assertStorefrontActivationHold(maskedBlockCommentJsonc, realProbe)
        ).toThrow(new RegExp(`Cannot activate ${label}`, 'u'));
      }
    }

    // Mixed-case / noncanonical labels (e.g. StOrEs) MUST fail the standalone hold check.
    const mixedCaseJsonc = `{
      "vars": {
        "SUBDOMAIN_REDIRECT_APPS": "apps,StOrEs",
      },
    }`;
    expect(() =>
      assertStorefrontActivationHold(mixedCaseJsonc, realProbe)
    ).toThrow(/Noncanonical redirect app label "StOrEs"/u);

    // Malformed JSONC and duplicate keys fail closed.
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

    // Execute the REAL imported Storefront wrapResponse directly.
    const realProbe = await probeStorefrontBridgeParity(
      wrapResponse!,
      storefrontBridgeConfig.mounts
    );
    if (realProbe.parityPassed) {
      expect(() => assertStorefrontFullParity(realProbe)).not.toThrow();
    } else {
      // Pre-parity Storefront redirects machine paths (e.g. stores/api -> 307):
      // full parity MUST fail, and activation hold MUST forbid every Storefront label.
      expect(realProbe.redirectedMachine).toContain(
        'stores.tuturuuu.com/api -> 307'
      );
      expect(() => assertStorefrontFullParity(realProbe)).toThrow(
        /redirected machine\/non-nav requests/u
      );
      const committedApps = parseCommittedRedirectApps(
        COMMITTED_WRANGLER_JSONC
      );
      for (const label of STOREFRONT_LABELS) {
        expect(committedApps).not.toContain(label);
      }
    }

    // Full behavioral parity handler passes strict zero-tolerance parity across
    // all prefixes (exact, nested, /en, /vi, uppercase, mixed-case, encoded, %2fx).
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

    // Mutant 1: dropping a single prefix from Storefront's set MUST fail strict parity and activation hold.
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

    // Mutant 2: stubbing the classifier to return false MUST fail strict parity and activation hold.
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

    // Mutant 3: breaking navigation redirects MUST fail strict parity and activation hold.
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

  describe.each(STOREFRONT_LABELS)(
    '%s.tuturuuu.com -> /storefront',
    (label) => {
      const origin = `https://${label}.tuturuuu.com`;
      const committedApps = parseCommittedRedirectApps(
        COMMITTED_WRANGLER_JSONC
      );
      const unlistedAllowlist = committedApps
        .filter(
          (app) => !(STOREFRONT_LABELS as readonly string[]).includes(app)
        )
        .join(',');

      it('passes through everything without redirecting when unlisted in SUBDOMAIN_REDIRECT_APPS', async () => {
        for (const path of [
          '/',
          ...BEHAVIORAL_NAV_PROBES,
          ...BEHAVIORAL_MACHINE_PROBES,
        ]) {
          const { env, fetch } = setup(
            label,
            undefined,
            undefined,
            unlistedAllowlist
          );
          const request = new Request(`${origin}${path}`, {
            method: 'GET',
            headers: DOC_NAV,
          });
          const response = await handleSubdomainRedirect(request, env);
          expect(response.status, `unlisted GET ${origin}${path}`).toBe(200);
          expect(
            response.headers.get('location'),
            `unlisted GET ${origin}${path}`
          ).toBeNull();
          expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
        }

        const { env, fetch } = setup(
          label,
          undefined,
          undefined,
          unlistedAllowlist
        );
        const postRequest = new Request(`${origin}/demo`, {
          method: 'POST',
          headers: DOC_NAV,
          body: '{}',
        });
        const postResponse = await handleSubdomainRedirect(postRequest, env);
        expect(postResponse.status).toBe(200);
        expect(postResponse.headers.get('location')).toBeNull();
        expect(fetch).toHaveBeenCalledExactlyOnceWith(postRequest);
      });

      it.each([
        ['GET', '/', ''],
        ['HEAD', '/', ''],
        ['GET', '/demo', '/demo'],
        ['GET', '/demo/', '/demo'],
        ['GET', '/apix', '/apix'],
        ['GET', '/en/demo/', '/en/demo'],
        [
          'GET',
          '/vi/demo/products/p1/?q=a%2Fb&q=2&space=a%20b',
          '/vi/demo/products/p1?q=a%2Fb&q=2&space=a%20b',
        ],
        ['GET', '/store/demo/cart/?ref=1', '/store/demo/cart?ref=1'],
      ] as const)(
        'when listed, classifies %s %s as document and redirects to /storefront%s at 307 canary',
        async (method, path, suffix) => {
          const pathname = new URL(`${origin}${path}`).pathname;
          expect(classifySubdomainMachinePath(label, pathname).machine).toBe(
            false
          );

          const { env, fetch } = setup(label, '307');
          const response = await handleSubdomainRedirect(
            new Request(`${origin}${path}`, { method, headers: DOC_NAV }),
            env
          );
          expect(response.status).toBe(307);
          expect(response.headers.get('location')).toBe(
            `https://tuturuuu.com/storefront${suffix}`
          );
          expect(response.headers.get('cache-control')).toBe('no-store');
          expect(response.headers.get('strict-transport-security')).toBe(
            'max-age=63072000'
          );
          expect(fetch).not.toHaveBeenCalled();
        }
      );

      it.each(EXPECTED_STOREFRONT_MACHINE_PREFIXES)(
        'when listed, classifies %s (exact, nested, localized, case and encoded variants) as machine and never redirects',
        async (prefix) => {
          const variants = buildPerPrefixMachineProbes([prefix]);
          for (const path of variants) {
            const pathname = new URL(`${origin}${path}`).pathname;
            expect(
              classifySubdomainMachinePath(label, pathname).machine,
              `${origin}${path}`
            ).toBe(true);

            const { env, fetch } = setup(label, '307');
            const request = new Request(`${origin}${path}`, {
              headers: DOC_NAV,
            });
            const response = await handleSubdomainRedirect(request, env);
            expect(response.status, `${origin}${path}`).toBe(200);
            expect(
              response.headers.get('location'),
              `${origin}${path}`
            ).toBeNull();
            expect(response.headers.get('vary'), `${origin}${path}`).toBe(
              STRICT_NAVIGATION_VARY_HEADER
            );
            expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
          }
        }
      );

      it.each(EXTRA_MACHINE_PROBES)(
        'when listed, classifies edge machine path %s as machine and never redirects',
        async (path) => {
          const pathname = new URL(`${origin}${path}`).pathname;
          expect(classifySubdomainMachinePath(label, pathname).machine).toBe(
            true
          );

          const { env, fetch } = setup(label, '307');
          const request = new Request(`${origin}${path}`, { headers: DOC_NAV });
          const response = await handleSubdomainRedirect(request, env);
          expect(response.status).toBe(200);
          expect(response.headers.get('location')).toBeNull();
          expect(response.headers.get('vary')).toBe(
            STRICT_NAVIGATION_VARY_HEADER
          );
          expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
        }
      );

      it.each([
        ['POST', '/demo', DOC_NAV, '{}'],
        ['PUT', '/demo', DOC_NAV, '{}'],
        ['PATCH', '/demo', DOC_NAV, '{}'],
        ['DELETE', '/demo', DOC_NAV, undefined],
        [
          'GET',
          '/demo',
          { 'sec-fetch-mode': 'cors', accept: 'application/json' },
          undefined,
        ],
        ['GET', '/demo', { ...DOC_NAV, 'sec-purpose': 'prefetch' }, undefined],
        [
          'GET',
          '/demo',
          { ...DOC_NAV, 'x-requested-with': 'XMLHttpRequest' },
          undefined,
        ],
        ['GET', '/demo', { ...DOC_NAV, rsc: '1' }, undefined],
        ['GET', '/demo', { ...DOC_NAV, 'x-tsr-serverfn': '1' }, undefined],
      ] as const)(
        'when listed, forwards %s non-navigation traffic without issuing a gateway redirect',
        async (method, path, headers, body) => {
          const { env, fetch } = setup(label, '307');
          const request = new Request(`${origin}${path}`, {
            method,
            headers,
            ...(body === undefined ? {} : { body }),
          });
          const response = await handleSubdomainRedirect(request, env);
          expect(response.status).toBe(200);
          expect(response.headers.get('location')).toBeNull();
          expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
        }
      );

      it('passes downstream upstream responses with merged Vary (activation requires Storefront alias parity first)', async () => {
        const downstream = new Response(null, {
          status: 404,
          headers: { 'x-upstream-sentinel': 'storefront-fixed-head' },
        });
        const { env, fetch } = setup(label, '307', async () => downstream);
        const request = new Request(`${origin}/api/build-info`, {
          method: 'POST',
          headers: DOC_NAV,
          body: '{}',
        });
        const response = await handleSubdomainRedirect(request, env);
        expect(response.status).toBe(404);
        expect(response.headers.get('location')).toBeNull();
        expect(response.headers.get('x-upstream-sentinel')).toBe(
          'storefront-fixed-head'
        );
        expect(response.headers.get('vary')).toBe(
          STRICT_NAVIGATION_VARY_HEADER
        );
        expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
      });
    }
  );

  it('refuses storefront.tutur3u.com when SHARED_HOST is tuturuuu.com', async () => {
    const { env, fetch } = setup('storefront', '307');
    const response = await handleSubdomainRedirect(
      new Request('https://storefront.tutur3u.com/demo', { headers: DOC_NAV }),
      env
    );
    expect(response.status).toBe(404);
    expect(response.headers.get('location')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});
