import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { resolve } from 'node:path';
import { parseAst } from 'vite';
import { describe, expect, it, vi } from 'vitest';
import {
  CANONICAL_MACHINE_PATH_PREFIXES,
  classifyMachinePath,
  STRICT_NAVIGATION_VARY_HEADER,
} from '../../../packages/utils/src/one-origin-routing';
import { publicAssets as STOREFRONT_PUBLIC_ASSETS } from '../../storefront/src/start-bridge/public-assets.bridge.gen';
import {
  APP_PUBLIC_ASSETS,
  handleSubdomainRedirect,
  MACHINE_PATH_PREFIXES,
} from './subdomain-redirect';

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

function extractStringArrayConstant(
  source: string,
  name: string
): string[] | null {
  const match = new RegExp(
    `(?:export\\s+)?const\\s+${name}\\s*=\\s*\\[([\\s\\S]*?)\\]`,
    'u'
  ).exec(source);
  if (!match) return null;
  const items = [...match[1]!.matchAll(/['"]([^'"]+)['"]/gu)].map(
    (entry) => entry[1]!
  );
  return items.length > 0 ? items : null;
}

function parseCommittedRedirectApps(jsonc: string): string[] {
  const match = /"SUBDOMAIN_REDIRECT_APPS"\s*:\s*"([^"]*)"/u.exec(jsonc);
  if (!match) {
    throw new Error(
      'Unable to parse SUBDOMAIN_REDIRECT_APPS from wrangler.subdomain-redirect.jsonc'
    );
  }
  return match[1]!
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

interface AstNode {
  type: string;
  [key: string]: unknown;
}

function isAstNode(value: unknown): value is AstNode {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    typeof (value as AstNode).type === 'string'
  );
}

function collectPatternNames(pattern: unknown, out: Set<string>) {
  if (!isAstNode(pattern)) return;
  if (pattern.type === 'Identifier' && typeof pattern.name === 'string') {
    out.add(pattern.name);
  } else if (pattern.type === 'AssignmentPattern') {
    collectPatternNames(pattern.left, out);
  } else if (pattern.type === 'RestElement') {
    collectPatternNames(pattern.argument, out);
  } else if (
    pattern.type === 'ArrayPattern' &&
    Array.isArray(pattern.elements)
  ) {
    for (const el of pattern.elements) collectPatternNames(el, out);
  } else if (
    pattern.type === 'ObjectPattern' &&
    Array.isArray(pattern.properties)
  ) {
    for (const prop of pattern.properties) {
      if (!isAstNode(prop)) continue;
      if (prop.type === 'RestElement') collectPatternNames(prop.argument, out);
      else collectPatternNames(prop.value, out);
    }
  }
}

function collectDirectDeclarations(statements: unknown, out: Set<string>) {
  if (!Array.isArray(statements)) return;
  for (const stmt of statements) {
    if (!isAstNode(stmt)) continue;
    if (
      stmt.type === 'VariableDeclaration' &&
      Array.isArray(stmt.declarations)
    ) {
      for (const decl of stmt.declarations) {
        if (isAstNode(decl)) collectPatternNames(decl.id, out);
      }
    } else if (
      (stmt.type === 'FunctionDeclaration' ||
        stmt.type === 'ClassDeclaration') &&
      isAstNode(stmt.id) &&
      typeof stmt.id.name === 'string'
    ) {
      out.add(stmt.id.name);
    }
  }
}

function isShadowed(
  name: string,
  innerScopes: readonly Set<string>[]
): boolean {
  return innerScopes.some((scope) => scope.has(name));
}

function isValueReference(node: AstNode, parent: AstNode | null): boolean {
  if (node.type !== 'Identifier' || typeof node.name !== 'string') return false;
  if (!parent) return true;
  if (
    parent.type === 'ImportSpecifier' ||
    parent.type === 'ImportDefaultSpecifier' ||
    parent.type === 'ImportNamespaceSpecifier' ||
    parent.type === 'ExportSpecifier'
  ) {
    return false;
  }
  if (
    parent.type === 'MemberExpression' &&
    parent.property === node &&
    parent.computed !== true
  ) {
    return false;
  }
  if (
    parent.type === 'Property' &&
    parent.key === node &&
    parent.computed !== true &&
    parent.shorthand !== true
  ) {
    return false;
  }
  if (
    parent.type === 'MethodDefinition' &&
    parent.key === node &&
    parent.computed !== true
  ) {
    return false;
  }
  if (parent.type === 'VariableDeclarator' && parent.id === node) return false;
  if (
    (parent.type === 'FunctionDeclaration' ||
      parent.type === 'FunctionExpression' ||
      parent.type === 'ClassDeclaration' ||
      parent.type === 'ClassExpression') &&
    parent.id === node
  ) {
    return false;
  }
  return true;
}

function walkScopedAst(
  node: AstNode,
  parent: AstNode | null,
  innerScopes: Set<string>[],
  fnDepth: number,
  visitor: (
    n: AstNode,
    p: AstNode | null,
    scopes: readonly Set<string>[],
    functionDepth: number
  ) => void
) {
  visitor(node, parent, innerScopes, fnDepth);

  let pushedScope = false;
  let nextFnDepth = fnDepth;

  if (
    node.type === 'FunctionDeclaration' ||
    node.type === 'FunctionExpression' ||
    node.type === 'ArrowFunctionExpression'
  ) {
    const scope = new Set<string>();
    if (
      node.type === 'FunctionExpression' &&
      isAstNode(node.id) &&
      typeof node.id.name === 'string'
    ) {
      scope.add(node.id.name);
    }
    if (Array.isArray(node.params)) {
      for (const param of node.params) collectPatternNames(param, scope);
    }
    if (isAstNode(node.body) && node.body.type === 'BlockStatement') {
      collectDirectDeclarations(node.body.body, scope);
    }
    innerScopes.push(scope);
    pushedScope = true;
    nextFnDepth = fnDepth + 1;
  } else if (node.type === 'BlockStatement' && parent !== null) {
    const scope = new Set<string>();
    collectDirectDeclarations(node.body, scope);
    innerScopes.push(scope);
    pushedScope = true;
  } else if (node.type === 'CatchClause') {
    const scope = new Set<string>();
    collectPatternNames(node.param, scope);
    innerScopes.push(scope);
    pushedScope = true;
  } else if (
    node.type === 'ForStatement' ||
    node.type === 'ForInStatement' ||
    node.type === 'ForOfStatement'
  ) {
    const scope = new Set<string>();
    const decl = node.init ?? node.left;
    if (isAstNode(decl) && decl.type === 'VariableDeclaration') {
      collectDirectDeclarations([decl], scope);
    }
    innerScopes.push(scope);
    pushedScope = true;
  }

  for (const [key, value] of Object.entries(node)) {
    if (key === 'type' || key === 'start' || key === 'end') continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (isAstNode(item)) {
          walkScopedAst(item, node, innerScopes, nextFnDepth, visitor);
        }
      }
    } else if (isAstNode(value)) {
      walkScopedAst(value, node, innerScopes, nextFnDepth, visitor);
    }
  }

  if (pushedScope) innerScopes.pop();
}

function extractPrefixListFromAst(
  expr: unknown,
  sharedPrefixLocalName: string | null
): string[] | null {
  if (!isAstNode(expr)) return null;
  if (
    sharedPrefixLocalName &&
    expr.type === 'Identifier' &&
    expr.name === sharedPrefixLocalName
  ) {
    return [...CANONICAL_MACHINE_PATH_PREFIXES];
  }
  if (expr.type !== 'ArrayExpression') return null;
  const elements = expr.elements;
  if (!Array.isArray(elements) || elements.length === 0) return null;
  const items: string[] = [];
  for (const element of elements) {
    if (!isAstNode(element)) return null;
    if (element.type === 'Literal' && typeof element.value === 'string') {
      items.push(element.value);
    } else if (
      element.type === 'TemplateLiteral' &&
      Array.isArray(element.expressions) &&
      element.expressions.length === 0 &&
      Array.isArray(element.quasis) &&
      element.quasis.length === 1 &&
      isAstNode(element.quasis[0]) &&
      typeof (element.quasis[0].value as { cooked?: unknown })?.cooked ===
        'string'
    ) {
      items.push((element.quasis[0].value as { cooked: string }).cooked);
    } else if (
      element.type === 'SpreadElement' &&
      sharedPrefixLocalName &&
      isAstNode(element.argument) &&
      element.argument.type === 'Identifier' &&
      element.argument.name === sharedPrefixLocalName
    ) {
      items.push(...CANONICAL_MACHINE_PATH_PREFIXES);
    } else {
      return null;
    }
  }
  return items.length > 0 ? items : null;
}

/**
 * Verifies Storefront's alias machine-path parity via scope-aware ESTree AST
 * inspection (ignoring comments). Requires a valid prefix list (imported or
 * parsed, including `[...CANONICAL_MACHINE_PATH_PREFIXES]`) that is actually
 * referenced unshadowed in an executable classification call path inside a
 * function, and never early-returns past the activation hold check.
 */
function assertStorefrontMachineParity(
  storefrontConfigSource: string,
  committedRedirectApps: readonly string[]
) {
  const stripped = stripTypeScriptTypes(storefrontConfigSource, {
    mode: 'strip',
  });
  const ast = parseAst(stripped) as unknown as AstNode;

  let sharedPrefixLocalName: string | null = null;
  let hasAliasDecl = false;
  let aliasInit: unknown = undefined;
  let hasLegacyRedirectSet = false;

  // Pass 1: module-level imports, ALIAS_MACHINE_PATH_PREFIXES, and legacy redirect Set.
  walkScopedAst(ast, null, [], 0, (node, _parent, _scopes, fnDepth) => {
    if (
      fnDepth === 0 &&
      node.type === 'ImportDeclaration' &&
      isAstNode(node.source) &&
      node.source.type === 'Literal' &&
      typeof node.source.value === 'string'
    ) {
      const mod = node.source.value;
      if (
        mod === '@tuturuuu/utils/one-origin-routing' ||
        mod.endsWith('/one-origin-routing') ||
        mod.endsWith('/one-origin-routing.ts')
      ) {
        for (const spec of Array.isArray(node.specifiers)
          ? node.specifiers
          : []) {
          if (
            isAstNode(spec) &&
            spec.type === 'ImportSpecifier' &&
            isAstNode(spec.imported) &&
            isAstNode(spec.local) &&
            spec.imported.name === 'CANONICAL_MACHINE_PATH_PREFIXES' &&
            typeof spec.local.name === 'string'
          ) {
            sharedPrefixLocalName = spec.local.name;
          }
        }
      }
    }

    if (
      node.type === 'VariableDeclarator' &&
      isAstNode(node.id) &&
      node.id.type === 'Identifier'
    ) {
      if (fnDepth === 0 && node.id.name === 'ALIAS_MACHINE_PATH_PREFIXES') {
        hasAliasDecl = true;
        aliasInit = node.init;
      }
      if (
        node.id.name === 'redirects' &&
        isAstNode(node.init) &&
        node.init.type === 'NewExpression' &&
        isAstNode(node.init.callee) &&
        node.init.callee.type === 'Identifier' &&
        node.init.callee.name === 'Set'
      ) {
        hasLegacyRedirectSet = true;
      }
    }
  });

  // Validate ALIAS_MACHINE_PATH_PREFIXES whenever declared (null parse fails closed).
  if (hasAliasDecl) {
    const parsed = extractPrefixListFromAst(aliasInit, sharedPrefixLocalName);
    if (!parsed) {
      throw new Error(
        'ALIAS_MACHINE_PATH_PREFIXES in apps/storefront/start-bridge.config.ts could not be parsed'
      );
    }
    expect([...parsed].sort()).toEqual(
      [...CANONICAL_MACHINE_PATH_PREFIXES].sort()
    );
  }

  // Pass 2: require a scope-resolved, unshadowed runtime usage of the validated
  // prefix binding inside an executable classification path (function body).
  const activeBindings = new Set<string>();
  if (hasAliasDecl) activeBindings.add('ALIAS_MACHINE_PATH_PREFIXES');
  if (sharedPrefixLocalName) activeBindings.add(sharedPrefixLocalName);

  let usedInClassificationCallPath = false;
  if (activeBindings.size > 0) {
    walkScopedAst(ast, null, [], 0, (node, parent, scopes, fnDepth) => {
      if (fnDepth === 0) return;
      if (!isValueReference(node, parent)) return;
      const name = node.name as string;
      if (!activeBindings.has(name) || isShadowed(name, scopes)) return;
      if (!parent) return;
      const isCallArg =
        parent.type === 'CallExpression' &&
        Array.isArray(parent.arguments) &&
        parent.arguments.includes(node);
      const isMemberObject =
        parent.type === 'MemberExpression' && parent.object === node;
      const isSpreadValue =
        parent.type === 'SpreadElement' && parent.argument === node;
      const isForOfTarget =
        parent.type === 'ForOfStatement' && parent.right === node;
      const isConditionalOrReturn =
        parent.type === 'ConditionalExpression' ||
        parent.type === 'ReturnStatement';
      if (
        isCallArg ||
        isMemberObject ||
        isSpreadValue ||
        isForOfTarget ||
        isConditionalOrReturn
      ) {
        usedInClassificationCallPath = true;
      }
    });
  }

  const parityAdopted =
    activeBindings.size > 0 &&
    usedInClassificationCallPath &&
    !hasLegacyRedirectSet;

  // Single unified exit: never early-return past the activation check.
  if (!parityAdopted) {
    if (activeBindings.size > 0 && !usedInClassificationCallPath) {
      throw new Error(
        'Storefront machine-path prefix binding is declared/imported but not used in an unshadowed classification call path'
      );
    }
    if (!hasLegacyRedirectSet) {
      throw new Error(
        'apps/storefront/start-bridge.config.ts is missing ALIAS_MACHINE_PATH_PREFIXES and CANONICAL_MACHINE_PATH_PREFIXES'
      );
    }
    for (const label of STOREFRONT_LABELS) {
      if (committedRedirectApps.includes(label)) {
        throw new Error(
          `Cannot activate ${label} in wrangler.subdomain-redirect.jsonc before apps/storefront/start-bridge.config.ts adopts machine-path parity`
        );
      }
    }
  }
}

function setup(
  label: string,
  status: string | undefined = '307',
  upstream?: (request: Request) => Promise<Response>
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
      SUBDOMAIN_REDIRECT_APPS: label,
      [`APP_${key}`]: { fetch },
      ...(status === undefined
        ? {}
        : { [`${key}_LEGACY_REDIRECT_STATUS`]: status }),
    },
  };
}

describe('Storefront legacy redirect declarations and machine-path parity', () => {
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

  it('shares CANONICAL_MACHINE_PATH_PREFIXES and Storefront host inventory without silent skips', () => {
    // Gateway MUST re-export the exact shared packages/utils constant.
    expect(MACHINE_PATH_PREFIXES).toBe(CANONICAL_MACHINE_PATH_PREFIXES);

    const utilsSource = readFileSync(
      resolve(__dirname, '../../../packages/utils/src/one-origin-routing.ts'),
      'utf8'
    );
    const utilsParsed = extractStringArrayConstant(
      utilsSource,
      'CANONICAL_MACHINE_PATH_PREFIXES'
    );
    expect(utilsParsed).not.toBeNull();
    expect([...(utilsParsed ?? [])].sort()).toEqual(
      [...EXPECTED_STOREFRONT_MACHINE_PREFIXES].sort()
    );

    // Every verified Storefront host label must be present in Storefront's own config.
    const storefrontConfigSource = readFileSync(
      resolve(__dirname, '../../storefront/start-bridge.config.ts'),
      'utf8'
    );
    for (const host of [
      'store.tuturuuu.com',
      'storefront.tuturuuu.com',
      'stores.tuturuuu.com',
      'storefronts.tuturuuu.com',
    ]) {
      expect(storefrontConfigSource, host).toContain(`'${host}'`);
    }

    const committedRedirectApps = parseCommittedRedirectApps(
      readFileSync(
        resolve(__dirname, '../wrangler.subdomain-redirect.jsonc'),
        'utf8'
      )
    );
    assertStorefrontMachineParity(
      storefrontConfigSource,
      committedRedirectApps
    );

    // Storefront publicAssets must be wired directly into APP_PUBLIC_ASSETS.
    expect(APP_PUBLIC_ASSETS.get('storefront')).toBe(STOREFRONT_PUBLIC_ASSETS);
    expect([...STOREFRONT_PUBLIC_ASSETS]).toContain('/robots.txt');
  });

  it('fails closed on missing, commented, re-exported, property-only, shadowed, unparseable, drifted or early-activated Storefront parity and admits legitimate spreads', () => {
    expect(() =>
      assertStorefrontMachineParity(
        'export default defineBridgeAppConfig({});',
        []
      )
    ).toThrow(/missing ALIAS_MACHINE_PATH_PREFIXES/u);

    // Comment mentioning shared import strings next to an unparseable constant fails closed.
    expect(() =>
      assertStorefrontMachineParity(
        [
          "// import { CANONICAL_MACHINE_PATH_PREFIXES } from '@tuturuuu/utils/one-origin-routing';",
          'export const ALIAS_MACHINE_PATH_PREFIXES = computeAtRuntime();',
        ].join('\n'),
        ['store']
      )
    ).toThrow(/could not be parsed/u);

    // Genuine shared import next to an unparseable ALIAS_MACHINE_PATH_PREFIXES fails closed.
    expect(() =>
      assertStorefrontMachineParity(
        [
          "import { CANONICAL_MACHINE_PATH_PREFIXES } from '@tuturuuu/utils/one-origin-routing';",
          'export const ALIAS_MACHINE_PATH_PREFIXES = computeAtRuntime();',
        ].join('\n'),
        ['store']
      )
    ).toThrow(/could not be parsed/u);

    // Re-export only (aliased import + export { X }) fails closed.
    expect(() =>
      assertStorefrontMachineParity(
        [
          "import { CANONICAL_MACHINE_PATH_PREFIXES as X } from '@tuturuuu/utils/one-origin-routing';",
          'export { X };',
        ].join('\n'),
        ['store']
      )
    ).toThrow(/not used in an unshadowed classification call path/u);

    // Unrelated object/member property name matching alias fails closed.
    expect(() =>
      assertStorefrontMachineParity(
        [
          "import { CANONICAL_MACHINE_PATH_PREFIXES as X } from '@tuturuuu/utils/one-origin-routing';",
          'export function f(obj: { X: string[] }) { return { X: obj.X }; }',
        ].join('\n'),
        ['store']
      )
    ).toThrow(/not used in an unshadowed classification call path/u);

    // Shadowed parameter or local variable fails closed.
    expect(() =>
      assertStorefrontMachineParity(
        [
          "import { CANONICAL_MACHINE_PATH_PREFIXES as X } from '@tuturuuu/utils/one-origin-routing';",
          'export function f(X: string[]) { return X.some(() => true); }',
        ].join('\n'),
        ['store']
      )
    ).toThrow(/not used in an unshadowed classification call path/u);

    expect(() =>
      assertStorefrontMachineParity(
        [
          "import { CANONICAL_MACHINE_PATH_PREFIXES as X } from '@tuturuuu/utils/one-origin-routing';",
          "export function f() { const X = ['/other']; return classifyMachinePath('/', X); }",
        ].join('\n'),
        ['store']
      )
    ).toThrow(/not used in an unshadowed classification call path/u);

    // Legacy unguarded redirects Set still present fails activation check even with shared import.
    expect(() =>
      assertStorefrontMachineParity(
        [
          "import { CANONICAL_MACHINE_PATH_PREFIXES, classifyMachinePath } from '@tuturuuu/utils/one-origin-routing';",
          'export function isAliasMachinePath(p: string) { return classifyMachinePath(p, CANONICAL_MACHINE_PATH_PREFIXES); }',
          "export function wrap() { const redirects = new Set(['storefront.tuturuuu.com']); return redirects; }",
        ].join('\n'),
        ['store']
      )
    ).toThrow(/Cannot activate store/u);

    // Commented-out legacy redirect set fails closed.
    expect(() =>
      assertStorefrontMachineParity(
        "// const redirects = new Set(['storefront.tuturuuu.com']);",
        []
      )
    ).toThrow(/missing ALIAS_MACHINE_PATH_PREFIXES/u);

    // Drifted literal array fails closed.
    expect(() =>
      assertStorefrontMachineParity(
        [
          "export const ALIAS_MACHINE_PATH_PREFIXES = ['/api'] as const;",
          'export function isAliasMachinePath(p: string) { return classifyMachinePath(p, ALIAS_MACHINE_PATH_PREFIXES); }',
        ].join('\n'),
        []
      )
    ).toThrow();

    // Pre-parity legacy redirect set cannot be activated.
    expect(() =>
      assertStorefrontMachineParity(
        "const redirects = new Set(['storefront.tuturuuu.com']);",
        ['store']
      )
    ).toThrow(/Cannot activate store/u);

    // Valid matching literal array used in classification path passes.
    const matchingList = [
      `export const ALIAS_MACHINE_PATH_PREFIXES = ${JSON.stringify(
        CANONICAL_MACHINE_PATH_PREFIXES
      )} as const;`,
      'export function isAliasMachinePath(p: string, assets?: ReadonlySet<string>) {',
      '  const prefixes = assets ? [...ALIAS_MACHINE_PATH_PREFIXES, ...assets] : ALIAS_MACHINE_PATH_PREFIXES;',
      '  return classifyMachinePath(p, prefixes);',
      '}',
    ].join('\n');
    expect(() =>
      assertStorefrontMachineParity(matchingList, ['store'])
    ).not.toThrow();

    // Legitimate spread `[...CANONICAL_MACHINE_PATH_PREFIXES]` used in classification path passes.
    expect(() =>
      assertStorefrontMachineParity(
        [
          "import { CANONICAL_MACHINE_PATH_PREFIXES, classifyMachinePath } from '@tuturuuu/utils/one-origin-routing';",
          'export const ALIAS_MACHINE_PATH_PREFIXES = [...CANONICAL_MACHINE_PATH_PREFIXES] as const;',
          'export function isAliasMachinePath(p: string) { return classifyMachinePath(p, ALIAS_MACHINE_PATH_PREFIXES); }',
        ].join('\n'),
        ['store']
      )
    ).not.toThrow();

    // Direct spread inside classifyMachinePath call passes.
    expect(() =>
      assertStorefrontMachineParity(
        [
          "import { CANONICAL_MACHINE_PATH_PREFIXES, classifyMachinePath } from '@tuturuuu/utils/one-origin-routing';",
          'export const check = (p: string, extra: string[]) => classifyMachinePath(p, [...CANONICAL_MACHINE_PATH_PREFIXES, ...extra]);',
        ].join('\n'),
        ['store']
      )
    ).not.toThrow();
  });

  describe.each(STOREFRONT_LABELS)(
    '%s.tuturuuu.com -> /storefront',
    (label) => {
      const origin = `https://${label}.tuturuuu.com`;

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
        'redirects %s %s to /storefront%s at 307 canary',
        async (method, path, suffix) => {
          const pathname = new URL(`${origin}${path}`).pathname;
          expect(
            classifyMachinePath(pathname, CANONICAL_MACHINE_PATH_PREFIXES, {
              publicAssets: STOREFRONT_PUBLIC_ASSETS,
            }).machine
          ).toBe(false);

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

      it.each([
        ...EXPECTED_STOREFRONT_MACHINE_PREFIXES.flatMap((prefix) => [
          prefix === '/api' ? '/api/build-info' : prefix,
          `/en${prefix === '/api' ? '/api/build-info' : prefix}`,
          `/vi${prefix === '/api' ? '/api/build-info' : prefix}`,
        ]),
        '/api.',
        '/en/api.',
        '/API/BUILD-INFO',
        '//api/build-info',
        '/EN//API/build-info',
        '/%61pi/build-info',
        '/%2561pi/build-info',
        '/en/%61pi/build-info',
        '/api%2Fbuild-info',
        '/api%5Cbuild-info',
        '/api%252Fbuild-info',
        '/api%00',
        '/bad%ZZ',
        '/%2e%2e/api/build-info',
        '/api/v1/inventory/square/webhook/wh_1',
        '/api/v1/inventory/square/pos/callback?data=1',
        '/_SERVERFN/action',
        '/FAVICON.ICO',
        '/SITEMAP.XML',
        '/ROBOTS.TXT',
        '/en/robots.txt',
        '/vi/robots.txt',
        ...STOREFRONT_PUBLIC_ASSETS,
      ])('agrees with classifyMachinePath and forwards %s', async (path) => {
        const pathname = new URL(`${origin}${path}`).pathname;
        expect(
          classifyMachinePath(pathname, CANONICAL_MACHINE_PATH_PREFIXES, {
            publicAssets: STOREFRONT_PUBLIC_ASSETS,
          }).machine,
          `${label}${path}`
        ).toBe(true);

        const { env, fetch } = setup(label, '307');
        const request = new Request(`${origin}${path}`, { headers: DOC_NAV });
        const response = await handleSubdomainRedirect(request, env);
        expect(response.status, `${label}${path}`).toBe(200);
        expect(response.headers.get('location'), `${label}${path}`).toBeNull();
        expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
      });

      it.each([
        ['POST', DOC_NAV, 'payload'],
        ['PUT', DOC_NAV, 'payload'],
        ['PATCH', DOC_NAV, 'payload'],
        ['DELETE', DOC_NAV, undefined],
        ['GET', { ...DOC_NAV, accept: 'application/json' }, undefined],
        ['GET', { ...DOC_NAV, 'sec-fetch-mode': 'cors' }, undefined],
        [
          'GET',
          { ...DOC_NAV, 'x-requested-with': 'XMLHttpRequest' },
          undefined,
        ],
        ['GET', { ...DOC_NAV, rsc: '1' }, undefined],
        ['GET', { ...DOC_NAV, 'sec-purpose': 'prefetch' }, undefined],
      ] as const)(
        'forwards %s non-navigation traffic without issuing a gateway redirect',
        async (method, headers, body) => {
          const { env, fetch } = setup(label, '307');
          const request = new Request(`${origin}/en/demo/`, {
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

      it('passes downstream upstream responses verbatim (activation requires Storefront alias parity first)', async () => {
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
