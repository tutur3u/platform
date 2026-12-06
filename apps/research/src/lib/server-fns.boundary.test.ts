import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  serverFnTag: Symbol.for('tuturuuu.research.test.boundaryServerFn'),
}));

vi.mock('@tanstack/react-start', () => ({
  createCsrfMiddleware: vi.fn((options: unknown) => ({ options })),
  createStart: vi.fn((factory: () => unknown) => ({ config: factory() })),
  createServerFn: () => {
    const builder = {
      validator() {
        return builder;
      },
      handler<TResult>(fn: (ctx: { data: unknown }) => Promise<TResult>) {
        return Object.assign(async () => fn({ data: undefined }), {
          [mocks.serverFnTag]: true,
        });
      },
    };
    return builder;
  },
}));

vi.mock('@tanstack/react-start/server', () => ({
  getCookie: vi.fn(),
  getRequest: vi.fn(),
  setCookie: vi.fn(),
}));

import { routeTree } from '../routeTree.gen';
import * as serverFns from './server-fns';

const RESEARCH_APP_ROOT = join(import.meta.dirname, '../..');
const REPO_ROOT = join(RESEARCH_APP_ROOT, '../..');
const ALLOWED_SERVER_FN_FILE = 'src/lib/server-fns.ts';
const SKIPPED_DIRS = new Set([
  'node_modules',
  'dist',
  '.output',
  '.tanstack',
  '.vinxi',
  'coverage',
]);
const LANDING_AND_LOCALE_ALLOWLIST = new Set([
  'loadLocale',
  'loadLandingWorkspace',
]);

function walkSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIPPED_DIRS.has(entry.name)) continue;
      results.push(...walkSourceFiles(join(dir, entry.name)));
    } else if (
      /\.(?:ts|tsx|js|jsx|mts|cts|mjs|cjs)$/u.test(entry.name) &&
      !/\.test\.(?:ts|tsx|js|jsx|mts|cts|mjs|cjs)$/u.test(entry.name) &&
      entry.name !== 'routeTree.gen.ts'
    ) {
      results.push(join(dir, entry.name));
    }
  }
  return results;
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/\/\/[^\n]*/gu, '');
}

function collectRoutes(root: unknown): Array<{
  id: string;
  options?: { server?: unknown };
}> {
  const collected: Array<{ id: string; options?: { server?: unknown } }> = [];
  const visit = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    const route = node as {
      id?: string;
      fullPath?: string;
      options?: { server?: unknown };
      children?: unknown;
    };
    collected.push({
      id: route.fullPath ?? route.id ?? 'unknown',
      options: route.options,
    });
    const children = route.children;
    if (Array.isArray(children)) {
      for (const child of children) visit(child);
    } else if (children && typeof children === 'object') {
      for (const child of Object.values(children)) visit(child);
    }
  };
  visit(root);
  return collected;
}

describe('single server-function boundary and route server-option guards', () => {
  it('allows createServerFn only in apps/research/src/lib/server-fns.ts across the app, tsconfig includes, and research packages', () => {
    const tsconfig = JSON.parse(
      readFileSync(join(RESEARCH_APP_ROOT, 'tsconfig.json'), 'utf8')
    ) as { include?: string[] };
    const appFiles = walkSourceFiles(RESEARCH_APP_ROOT);
    const appRelPaths = appFiles.map((filePath) =>
      relative(RESEARCH_APP_ROOT, filePath).replaceAll('\\', '/')
    );

    expect(appFiles.length).toBeGreaterThan(15);
    expect(appRelPaths).toContain('cloudflare/routing.ts');
    for (const entry of tsconfig.include ?? []) {
      const target = join(RESEARCH_APP_ROOT, entry);
      if (walkSourceFiles(target).length > 0) {
        expect(
          appRelPaths.some((rel) => rel.startsWith(`${entry}/`)),
          `tsconfig include ${entry}`
        ).toBe(true);
      }
    }

    const serverFnViolations: string[] = [];
    const routeServerViolations: string[] = [];

    for (const filePath of appFiles) {
      const rel = relative(RESEARCH_APP_ROOT, filePath).replaceAll('\\', '/');
      const content = stripComments(readFileSync(filePath, 'utf8'));

      if (
        /\bcreateServerFn\b/u.test(content) &&
        rel !== ALLOWED_SERVER_FN_FILE
      ) {
        serverFnViolations.push(rel);
      }
      if (/\bcreate(?:API|Server)FileRoute\b/u.test(content)) {
        routeServerViolations.push(`${rel}: createAPI/ServerFileRoute`);
      }
      if (
        rel.startsWith('src/routes/') &&
        (/\bserver\s*:/u.test(content) ||
          /[{,]\s*server\s*[,}]/u.test(content) ||
          /\bhandlers\b/u.test(content))
      ) {
        routeServerViolations.push(`${rel}: server route option`);
      }
    }

    const packagesDir = join(REPO_ROOT, 'packages');
    const researchPackageDirs = readdirSync(packagesDir, {
      withFileTypes: true,
    })
      .filter(
        (entry) => entry.isDirectory() && entry.name.startsWith('research-')
      )
      .map((entry) => join(packagesDir, entry.name));
    expect(researchPackageDirs.length).toBeGreaterThanOrEqual(4);

    for (const pkgDir of researchPackageDirs) {
      for (const filePath of walkSourceFiles(pkgDir)) {
        const rel = relative(REPO_ROOT, filePath).replaceAll('\\', '/');
        const content = stripComments(readFileSync(filePath, 'utf8'));
        if (
          /\bcreateServerFn\b/u.test(content) ||
          /@tanstack\/react-start\b/u.test(content)
        ) {
          serverFnViolations.push(rel);
        }
      }
    }

    expect(serverFnViolations).toEqual([]);
    expect(routeServerViolations).toEqual([]);
  });

  it('registers no route with options.server in routeTree.gen', () => {
    const routes = collectRoutes(routeTree);
    expect(routes.length).toBeGreaterThanOrEqual(10);
    for (const route of routes) {
      expect(route.options?.server, route.id).toBeUndefined();
    }
  });

  it('requires every createServerFn in server-fns.ts to be a top-level exported const passing only access.workspaceId to the adapter', () => {
    const content = stripComments(
      readFileSync(join(RESEARCH_APP_ROOT, ALLOWED_SERVER_FN_FILE), 'utf8')
    );
    const allCreateServerFns = [...content.matchAll(/\bcreateServerFn\s*\(/gu)];
    const topLevelExports = [
      ...content.matchAll(
        /^export const ([A-Za-z0-9_]+)\s*=\s*createServerFn\s*\(/gmu
      ),
    ];

    expect(allCreateServerFns.length).toBeGreaterThanOrEqual(6);
    expect(allCreateServerFns.length).toBe(topLevelExports.length);

    const exportedNames = topLevelExports.map((match) => match[1] as string);
    const taggedExports = Object.entries(serverFns)
      .filter(
        ([, value]) =>
          typeof value === 'function' &&
          Boolean(
            (value as unknown as Record<symbol, unknown>)[mocks.serverFnTag]
          )
      )
      .map(([name]) => name);
    expect(new Set(exportedNames)).toEqual(new Set(taggedExports));
    for (const allowed of LANDING_AND_LOCALE_ALLOWLIST) {
      expect(exportedNames).toContain(allowed);
    }

    const allAdapterCalls = [
      ...content.matchAll(/\bstubResearchAdapter\.([A-Za-z0-9_]+)\s*\(/gu),
    ];
    const authorizedAdapterCalls = [
      ...content.matchAll(
        /\bstubResearchAdapter\.([A-Za-z0-9_]+)\s*\(\s*access\.workspaceId\s*[,)]/gu
      ),
    ];
    expect(allAdapterCalls.length).toBeGreaterThanOrEqual(4);
    expect(authorizedAdapterCalls.length).toBe(allAdapterCalls.length);
  });
});
