import { readFileSync } from 'node:fs';
// @ts-expect-error: the dependency-free CLI module ships no declarations.
import * as activeAppMounts from '../../../scripts/active-app-mounts.mjs';

const { parseJsonc, REDIRECT_CONFIG } = activeAppMounts as {
  parseJsonc: (text: string) => unknown;
  REDIRECT_CONFIG: string;
};

export const DOC_NAV = {
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};

export const STOREFRONT_LABELS = [
  'store',
  'stores',
  'storefronts',
  'storefront',
] as const;

export const STOREFRONT_ALIAS_HOSTS = [
  'storefront.tuturuuu.com',
  'stores.tuturuuu.com',
  'storefronts.tuturuuu.com',
] as const;

export const EXPECTED_STOREFRONT_MACHINE_PREFIXES = [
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

export function buildPerPrefixMachineProbes(
  prefixes: readonly string[]
): string[] {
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

export const PER_PREFIX_MACHINE_PROBES = buildPerPrefixMachineProbes(
  EXPECTED_STOREFRONT_MACHINE_PREFIXES
);

export const EXTRA_MACHINE_PROBES = [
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

export const BEHAVIORAL_MACHINE_PROBES = [
  ...PER_PREFIX_MACHINE_PROBES,
  ...EXTRA_MACHINE_PROBES,
] as const;

export const BEHAVIORAL_NAV_PROBES = ['/demo', '/en/demo', '/vi/demo'] as const;

export function readCommittedRedirectConfigJsonc(): string {
  return readFileSync(REDIRECT_CONFIG, 'utf8');
}

/**
 * Tokenizes JSONC (respecting strings, escapes, and line/block comments) to
 * reject unterminated block comments and duplicate object keys within the same
 * object scope before delegating parsing to the repo's canonical `parseJsonc`.
 */
function assertStrictJsoncObjectKeys(jsonc: string) {
  const stack: Array<
    | { kind: 'object'; expectKey: boolean; keys: Set<string> }
    | { kind: 'array' }
  > = [];
  let i = 0;
  const skipWsAndComments = () => {
    while (i < jsonc.length) {
      const ch = jsonc[i]!;
      if (/\s/u.test(ch)) {
        i += 1;
      } else if (ch === '/' && jsonc[i + 1] === '/') {
        i += 2;
        while (i < jsonc.length && jsonc[i] !== '\n') i += 1;
      } else if (ch === '/' && jsonc[i + 1] === '*') {
        i += 2;
        let closed = false;
        while (i < jsonc.length - 1) {
          if (jsonc[i] === '*' && jsonc[i + 1] === '/') {
            i += 2;
            closed = true;
            break;
          }
          i += 1;
        }
        if (!closed) {
          throw new Error(
            'Invalid JSONC in redirect config (unterminated block comment)'
          );
        }
      } else {
        break;
      }
    }
  };
  const readStringLiteral = (): string => {
    const start = i;
    i += 1;
    while (i < jsonc.length) {
      const ch = jsonc[i]!;
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '"') {
        i += 1;
        return JSON.parse(jsonc.slice(start, i)) as string;
      }
      i += 1;
    }
    throw new Error('Invalid JSONC in redirect config (unterminated string)');
  };

  while (i < jsonc.length) {
    skipWsAndComments();
    if (i >= jsonc.length) break;
    const ch = jsonc[i]!;
    const top = stack.at(-1);
    if (ch === '{') {
      if (top?.kind === 'object') top.expectKey = false;
      stack.push({ kind: 'object', expectKey: true, keys: new Set() });
      i += 1;
    } else if (ch === '}') {
      stack.pop();
      i += 1;
    } else if (ch === '[') {
      if (top?.kind === 'object') top.expectKey = false;
      stack.push({ kind: 'array' });
      i += 1;
    } else if (ch === ']') {
      stack.pop();
      i += 1;
    } else if (ch === ',') {
      if (top?.kind === 'object') top.expectKey = true;
      i += 1;
    } else if (ch === ':') {
      if (top?.kind === 'object') top.expectKey = false;
      i += 1;
    } else if (ch === '"') {
      const value = readStringLiteral();
      if (top?.kind === 'object' && top.expectKey) {
        if (top.keys.has(value)) {
          throw new Error(
            `Duplicate key ${JSON.stringify(value)} in redirect config`
          );
        }
        top.keys.add(value);
        top.expectKey = false;
      }
    } else {
      i += 1;
    }
  }
}

/**
 * Parses `SUBDOMAIN_REDIRECT_APPS` from the redirect Worker JSONC config using
 * the repo's canonical `parseJsonc` from `scripts/active-app-mounts.mjs`,
 * failing closed on parse errors, unterminated comments, and duplicate keys.
 */
export function parseCommittedRedirectApps(jsonc: string): string[] {
  assertStrictJsoncObjectKeys(jsonc);
  let parsed: unknown;
  try {
    parsed = parseJsonc(jsonc);
  } catch (error) {
    throw new Error(
      `Invalid JSONC in redirect config: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Expected root object in redirect config');
  }
  const vars = (parsed as { vars?: unknown }).vars;
  if (!vars || typeof vars !== 'object' || Array.isArray(vars)) {
    throw new Error('Missing vars object in redirect config');
  }
  const rawApps = (vars as { SUBDOMAIN_REDIRECT_APPS?: unknown })
    .SUBDOMAIN_REDIRECT_APPS;
  if (typeof rawApps !== 'string') {
    throw new Error(
      'Missing or non-string vars.SUBDOMAIN_REDIRECT_APPS in redirect config'
    );
  }
  return rawApps
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}
