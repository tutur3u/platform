import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { POLAR_API_VERSION } from './version';

/**
 * Repository guard: every Polar API request must carry an explicit
 * `Polar-Version`. SDK clients are built only by the factories in this
 * directory (which install the version hook), and raw HTTP to the Polar API
 * must set the header itself.
 */

const REPO_ROOT = resolve(__dirname, '../../../..');
const SCAN_ROOTS = ['apps', 'packages', 'scripts'];
// Paused runtimes that are not built or deployed (see active-runtime policy).
const SKIP_PATHS = ['apps/backend/', 'apps/tanstack-web/'];
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?|py|sh)$/;

const POLAR_DIR = 'packages/payment/src/polar/';
const VERSIONED_CLIENT = `${POLAR_DIR}version.ts`;
const CLIENT_FACTORIES = [`${POLAR_DIR}server.ts`, `${POLAR_DIR}client.ts`];
const SELF = `${POLAR_DIR}version-guard.test.ts`;

const POLAR_API_HOST = /\b(?:sandbox-)?api\.polar\.sh\b/;
const RAW_HTTP_CALL_JS =
  /\b(?:node)?[fF]etch\s*\(|\bundici\b|\baxios\b|\b(?:ky|got|wretch|needle|superagent)(?:\.\w+)?\s*\(|\bofetch\s*\(|\bhttps?\.(?:request|get)\s*\(|\bXMLHttpRequest\b/;
const RAW_HTTP_CALL_PY =
  /\burlopen\s*\(|\brequests\.|\bhttpx\.|\baiohttp\b|\burllib3\b|\bhttp\.client\b/;
const RAW_HTTP_CALL_SH = /\b(?:curl|wget)\b/;
const rawHttpCallFor = (file: string) =>
  file.endsWith('.py')
    ? RAW_HTTP_CALL_PY
    : file.endsWith('.sh')
      ? RAW_HTTP_CALL_SH
      : RAW_HTTP_CALL_JS;
// A header key in code, not a mention in a comment.
// Each form captures the value expression that follows the key.
const VERSION_HEADER_VALUE =
  /['"`]polar-version['"`]\s*(?::|,|\]\s*=)\s*([^,;)}\n]+)|\[\s*POLAR_VERSION_HEADER\s*\]\s*(?::|\]\s*=|=)\s*([^,;)}\n]+)|\(\s*POLAR_VERSION_HEADER\s*,\s*([^,;)}\n]+)|-H\s*['"]polar-version:\s*([^'"\s]*)/gi;
// The value must be the pin itself, as a literal or the shared constant.
const isPinnedVersionValue = (value: string) =>
  value === 'POLAR_API_VERSION' ||
  value === POLAR_API_VERSION ||
  new RegExp(`^(['"\`])${POLAR_API_VERSION}\\1$`).test(value);
// `new Polar(...)`, `new sdk.Polar(...)`, `new PolarCore(...)`,
// `new PolarClient(...)`; error classes and the versioned subclass are fine.
const SDK_CONSTRUCTOR =
  /\bnew\s+\(?\s*(?:[\w$]+\.)*(?!VersionedPolar\b)[\w$]*Polar(?:Core|Client|Sdk|SDK|Api|API)?\s*\)?\s*\(|\bReflect\.construct\s*\(/;
// A value alias would let `new Alias(...)` slip past SDK_CONSTRUCTOR.
const SDK_ALIAS =
  /\{[^}]*\bPolar(?:Core)?\s*(?:\bas\s+|:\s*)[\w$]+[^}]*\}|\bpolar_sdk\b|node_modules\/@polar-sh\//;
// Every quoted @polar-sh module path, wherever it appears in the file.
const POLAR_SPECIFIER = /['"`](@polar-sh(?:\/[^'"`\s]*)?)['"`]/g;

const count = (source: string, pattern: RegExp) =>
  [...source.matchAll(new RegExp(pattern.source, `${pattern.flags}g`))].length;

/**
 * Files that may name a @polar-sh module, and the only statements allowed to
 * name it. Model, error and webhook modules carry no HTTP client and may be
 * used anywhere. Everything that can send a request stays in version.ts,
 * which installs the version hook.
 */
const POLAR_MODULE_RULES: Record<string, Record<string, RegExp>> = {
  '@polar-sh/sdk': {
    [VERSIONED_CLIENT]: /import\s*\{\s*Polar\s*\}\s*from\s*'@polar-sh\/sdk'/,
    // The package entry re-exports the client class as a type only.
    [`${POLAR_DIR}index.ts`]:
      /export\s+type\s*\{\s*Polar\s*\}\s*from\s*'@polar-sh\/sdk'/,
  },
  '@polar-sh/sdk/hooks/hooks': {
    [VERSIONED_CLIENT]:
      /import\s*\{\s*SDKHooks\s*\}\s*from\s*'@polar-sh\/sdk\/hooks\/hooks'/,
  },
  '@polar-sh/sdk/lib/http': {
    [VERSIONED_CLIENT]:
      /import\s*\{\s*HTTPClient\s*\}\s*from\s*'@polar-sh\/sdk\/lib\/http'/,
    [`${POLAR_DIR}version.test.ts`]:
      /import\s*\{\s*HTTPClient\s*\}\s*from\s*'@polar-sh\/sdk\/lib\/http'/,
  },
  '@polar-sh/sdk/lib/sdks': {
    [`${POLAR_DIR}version.test.ts`]:
      /import\s*\{\s*ClientSDK\s*\}\s*from\s*'@polar-sh\/sdk\/lib\/sdks'/,
  },
  // Checkout and CustomerPortal build their own unversioned client.
  '@polar-sh/nextjs': {
    [`${POLAR_DIR}next/index.ts`]:
      /export\s*\{\s*Webhooks\s*\}\s*from\s*'@polar-sh\/nextjs'/,
  },
  '@polar-sh/checkout/embed': {
    [`${POLAR_DIR}checkout/embed.ts`]:
      /export\s*\*\s*from\s*'@polar-sh\/checkout\/embed'/,
  },
};

const isClientFreePolarModule = (specifier: string) =>
  !specifier.includes('..') &&
  /^@polar-sh\/sdk\/(?:models\/[\w/.-]+|webhooks(?:\.js)?)$/.test(specifier);

export type PolarVersionViolation = { file: string; rule: string };

export const findPolarVersionViolations = (
  file: string,
  source: string
): PolarVersionViolation[] => {
  const violations: PolarVersionViolation[] = [];
  const rawHttpCall = rawHttpCallFor(file);

  if (SDK_CONSTRUCTOR.test(source) || SDK_ALIAS.test(source)) {
    violations.push({
      file,
      rule: 'construct Polar clients only via @tuturuuu/payment/polar/server',
    });
  }
  const specifiers = new Set(
    [...source.matchAll(POLAR_SPECIFIER)].map(([, specifier = '']) => specifier)
  );
  for (const specifier of specifiers) {
    if (isClientFreePolarModule(specifier)) continue;
    const allowed = POLAR_MODULE_RULES[specifier]?.[file];
    const quoted = new RegExp(
      `['"\`]${specifier.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}['"\`]`
    );
    // Every mention of the module must be one of its allowed statements, so a
    // second statement on the same line or after a comment cannot slip in.
    if (!allowed || count(source, quoted) !== count(source, allowed)) {
      violations.push({
        file,
        rule: `use @tuturuuu/payment/polar instead of ${specifier}`,
      });
    }
  }
  if (POLAR_API_HOST.test(source) && rawHttpCall.test(source)) {
    const values = [...source.matchAll(VERSION_HEADER_VALUE)].map((match) =>
      (match.slice(1).find((value) => value !== undefined) ?? '').trim()
    );
    // One header per request: a second call in the same file needs its own.
    if (values.length < count(source, rawHttpCall)) {
      violations.push({
        file,
        rule: 'set the Polar-Version header on every raw Polar API request',
      });
    }
    for (const value of values.filter(
      (value) => !isPinnedVersionValue(value)
    )) {
      violations.push({
        file,
        rule: `raw Polar API requests must send Polar-Version ${POLAR_API_VERSION}, not ${value}`,
      });
    }
  }
  return violations;
};

const listTrackedSources = () =>
  execFileSync('git', ['ls-files', '-z', '--', ...SCAN_ROOTS], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\0')
    .filter(
      (file) =>
        SOURCE_FILE.test(file) &&
        !SKIP_PATHS.some((path) => file.startsWith(path)) &&
        existsSync(join(REPO_ROOT, file))
    );

describe('Polar version guard', () => {
  it('finds no unversioned Polar client or raw request in the repository', () => {
    const files = listTrackedSources();
    expect(files).toContain('packages/payment/src/polar/server.ts');

    const violations = files
      .filter((file) => file !== SELF)
      .flatMap((file) => {
        const source = readFileSync(join(REPO_ROOT, file), 'utf8');
        return /polar/i.test(source)
          ? findPolarVersionViolations(file, source)
          : [];
      });

    expect(violations).toEqual([]);
  }, 60_000);

  it('builds every client through the versioned subclass', () => {
    for (const file of CLIENT_FACTORIES) {
      const source = readFileSync(join(REPO_ROOT, file), 'utf8');
      expect(source, file).toMatch(/\bnew VersionedPolar\(/);
    }
    const versioned = readFileSync(join(REPO_ROOT, VERSIONED_CLIENT), 'utf8');
    // The versioned HTTP client is applied last, so options cannot replace it.
    expect(versioned).toMatch(
      /super\(\{\s*\.\.\.options,\s*httpClient:\s*createVersionedPolarHttpClient\(\)\s*\}\)/
    );
  });

  it('exposes only the webhook verifier from the Next.js adapter', () => {
    // Checkout and CustomerPortal from @polar-sh/nextjs build their own
    // unversioned SDK client, so they must stay unreachable.
    const source = readFileSync(
      join(REPO_ROOT, 'packages/payment/src/polar/next/index.ts'),
      'utf8'
    );
    const exports = source
      .split('\n')
      .filter((line) => /^\s*export\b/.test(line));
    expect(exports).toEqual(["export { Webhooks } from '@polar-sh/nextjs';"]);
  });

  describe('catches removals', () => {
    const app = 'apps/pay/src/app/api/example/route.ts';

    it.each([
      [
        "import { Polar } from '@tuturuuu/payment/polar';\nnew Polar({ accessToken });",
      ],
      ["const p = new PolarCore({ accessToken: '' });"],
      ["import { Polar as Client } from '@tuturuuu/payment/polar';"],
      ["const client = new sdk.Polar({ accessToken: 'x' });"],
    ])('flags a client constructed outside the factory: %s', (source) => {
      expect(findPolarVersionViolations(app, source)).toHaveLength(1);
    });

    it.each([
      ["import { Polar } from '@polar-sh/sdk';"],
      ["import { PolarCore } from '@polar-sh/sdk/core.js';"],
      ["import { Checkouts } from '@polar-sh/sdk/sdk/checkouts';"],
      ["import { Polar } from '@polar-sh/sdk/sdk/sdk';"],
      [
        "import { checkoutsCreate } from '@polar-sh/sdk/funcs/checkoutsCreate';",
      ],
      ["import { createPolar } from '@polar-sh/sdk/2027-01';"],
      ["import { Checkout } from '@polar-sh/nextjs';"],
      ["export { Checkout } from '@polar-sh/nextjs';"],
      ["import { Entitlements } from '@polar-sh/adapter-utils';"],
      ["const { Polar } = require('@polar-sh/sdk');"],
      ["const sdk = await import('@polar-sh/sdk');"],
      ["import '@polar-sh/sdk';"],
    ])('flags an unversioned SDK or adapter import: %s', (source) => {
      expect(findPolarVersionViolations(app, source)).toHaveLength(1);
    });

    it.each([
      ['packages/payment/src/polar/index.ts', "export * from '@polar-sh/sdk';"],
      [
        'packages/payment/src/polar/index.ts',
        "export { Polar } from '@polar-sh/sdk';",
      ],
      [
        'packages/payment/src/polar/extra.ts',
        "export { Checkout } from '@polar-sh/nextjs';",
      ],
      [
        'packages/payment/src/polar/extra.ts',
        "import { Polar } from '@polar-sh/sdk';",
      ],
      [
        'packages/payment/src/polar/index.ts',
        "export type { Polar } from '@polar-sh/sdk'; export { Polar as PolarClient } from '@polar-sh/sdk';",
      ],
      [
        'packages/payment/src/polar/version.ts',
        "import { Polar } from '@polar-sh/sdk';\nexport { Polar } from '@polar-sh/sdk';",
      ],
      [
        'apps/pay/src/app/api/example/route.ts',
        "/* ok */ import { checkoutsCreate } from '@polar-sh/sdk/funcs/checkoutsCreate';",
      ],
      [
        'apps/pay/src/app/api/example/route.ts',
        'const m = await import(`@polar-sh/sdk`);',
      ],
      [
        'apps/pay/src/app/api/example/route.ts',
        "import { Polar } from '@polar-sh/sdk/models/../sdk/sdk.js';",
      ],
      [
        'apps/pay/src/app/api/example/route.ts',
        'const client = new PolarClient({ accessToken: token });',
      ],
      [
        'apps/pay/src/app/api/example/route.ts',
        "await fetch('https://api.polar.sh/v1/x', { headers: { 'Polar-Version': '2027-01' } });",
      ],
      [
        'apps/pay/src/app/api/example/route.ts',
        "await ky.get('https://api.polar.sh/v1/products/');",
      ],
      [
        'apps/pay/src/app/api/example/route.ts',
        "await fetch('https://api.polar.sh/v1/a', { headers: { 'Polar-Version': '2026-10' } });\nawait fetch('https://api.polar.sh/v1/b');",
      ],
      [
        'apps/pay/src/app/api/example/route.ts',
        "await fetch('https://api.polar.sh/v1/x', { headers: { 'Polar-Version': process.env.POLAR_VERSION ?? '' } });",
      ],
      [
        'apps/pay/src/app/api/example/route.ts',
        "await fetch('https://api.polar.sh/v1/x', { headers: { 'Polar-Version': 'latest' } });",
      ],
      [
        'apps/pay/src/app/api/example/route.ts',
        "await fetch('https://api.polar.sh/v1/x', { headers: { [POLAR_VERSION_HEADER]: '2027-01' } });",
      ],
      [
        'apps/pay/src/app/api/example/route.ts',
        "headers.set(POLAR_VERSION_HEADER, '2027-01');\nawait fetch('https://api.polar.sh/v1/x', { headers });",
      ],
      [
        'apps/pay/src/app/api/example/route.ts',
        "await got.post('https://api.polar.sh/v1/checkouts/');",
      ],
      [
        'apps/pay/src/app/api/example/route.ts',
        "const { Polar: Raw } = require('@tuturuuu/payment/polar');",
      ],
      [
        'apps/pay/src/app/api/example/route.ts',
        'const client = new (sdk.Polar)({ accessToken });',
      ],
      [
        'apps/pay/src/app/api/example/route.ts',
        'const client = Reflect.construct(PolarClass, [{ accessToken }]);',
      ],
      [
        'apps/pay/src/app/api/example/route.ts',
        "const m = await import('@polar-sh/' + 'sdk');",
      ],
      [
        'apps/pay/src/app/api/example/route.ts',
        "const m = require('../../node_modules/@polar-sh/sdk/dist/commonjs/index.js');",
      ],
      [
        'scripts/example.py',
        'from polar_sdk import Polar\nPolar(access_token=token)',
      ],
      ['scripts/example.sh', 'curl -fsS https://api.polar.sh/v1/products/'],
    ])('flags runtime client exports from %s: %s', (file, source) => {
      expect(
        findPolarVersionViolations(file, source).length
      ).toBeGreaterThanOrEqual(1);
    });

    it('accepts model, error and webhook modules anywhere', () => {
      expect(
        findPolarVersionViolations(
          'scripts/verification/example.mjs',
          "import { productCreateToJSON } from '@polar-sh/sdk/models/components/productcreate';\nimport { validateEvent } from '@polar-sh/sdk/webhooks';"
        )
      ).toEqual([]);
    });

    it('flags the adapter star re-export that exposes Checkout', () => {
      expect(
        findPolarVersionViolations(
          'packages/payment/src/polar/next/index.ts',
          "export * from '@polar-sh/nextjs';"
        )
      ).toHaveLength(1);
    });

    it.each([
      [
        "await fetch('https://api.polar.sh/v1/checkouts/', { headers: { Authorization: token } });",
      ],
      [
        'const base = "https://sandbox-api.polar.sh/v1"; await fetch(`${base}/x`);',
      ],
      ["https.get('https://api.polar.sh/v1/products/', onResponse);"],
      [
        "// sends Polar-Version elsewhere\nawait fetch('https://api.polar.sh/v1/products/');",
      ],
    ])('flags raw HTTP without the version header: %s', (source) => {
      expect(findPolarVersionViolations(app, source)).toHaveLength(1);
    });

    it('flags raw Python HTTP without the version header', () => {
      expect(
        findPolarVersionViolations(
          'scripts/example.py',
          "urllib.request.urlopen('https://api.polar.sh/v1/products/')"
        )
      ).toHaveLength(1);
      expect(
        findPolarVersionViolations(
          'scripts/example.py',
          "s = requests.Session()\ns.get('https://api.polar.sh/v1/products/')"
        )
      ).toHaveLength(1);
    });

    it('accepts SDK error classes', () => {
      expect(
        findPolarVersionViolations(app, "throw new PolarError('x', meta);")
      ).toEqual([]);
    });

    it('accepts raw HTTP that sets the header', () => {
      expect(
        findPolarVersionViolations(
          app,
          "await fetch('https://api.polar.sh/v1/x', { headers: { 'Polar-Version': '2026-10' } });"
        )
      ).toEqual([]);
      expect(
        findPolarVersionViolations(
          app,
          "await fetch('https://api.polar.sh/v1/x', { headers: { 'polar-version': '2026-10' } });"
        )
      ).toEqual([]);
    });

    it.each([
      [
        'apps/pay/src/app/api/example/route.ts',
        "await fetch('https://api.polar.sh/v1/x', { headers: { [POLAR_VERSION_HEADER]: POLAR_API_VERSION } });",
      ],
      [
        'scripts/example.py',
        "requests.get('https://api.polar.sh/v1/x', headers={'Polar-Version': '2026-10'})",
      ],
      [
        'scripts/example.sh',
        "curl -fsS -H 'Polar-Version: 2026-10' https://api.polar.sh/v1/products/",
      ],
      [
        'apps/pay/src/app/api/example/route.ts',
        '// polar chart\nconst chart = new PolarisChart({});',
      ],
    ])('accepts versioned or unrelated code in %s: %s', (file, source) => {
      expect(findPolarVersionViolations(file, source)).toEqual([]);
    });

    it('accepts typed imports through the payment package', () => {
      expect(
        findPolarVersionViolations(
          app,
          "import type { Product } from '@tuturuuu/payment/polar';\nimport { createPolarClient } from '@tuturuuu/payment/polar/server';"
        )
      ).toEqual([]);
    });
  });
});
