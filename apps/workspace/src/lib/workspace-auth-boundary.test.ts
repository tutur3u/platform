// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC_ROOT = join(process.cwd(), 'src');

function walkTsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return walkTsFiles(full);
    if (!/\.(ts|tsx)$/u.test(entry.name)) return [];
    if (/\.(test|spec)\.(ts|tsx)$/u.test(entry.name)) return [];
    return [full];
  });
}

function stripComments(source: string) {
  return source
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .replace(/(^|[^:])\/\/.*$/gmu, '$1');
}

describe('workspace satellite-auth and API-guard boundaries', () => {
  it('never imports @tuturuuu/utils/user-helper or actorless shared WorkspaceWrapper', () => {
    const violations: string[] = [];
    for (const file of walkTsFiles(SRC_ROOT)) {
      const code = stripComments(readFileSync(file, 'utf8'));
      const rel = relative(SRC_ROOT, file);
      if (/@tuturuuu\/utils\/user-helper/u.test(code)) {
        violations.push(`${rel}: forbidden @tuturuuu/utils/user-helper import`);
      }
      if (/@tuturuuu\/ui\/custom\/workspace-wrapper/u.test(code)) {
        violations.push(
          `${rel}: forbidden shared @tuturuuu/ui/custom/workspace-wrapper import`
        );
      }
      if (/@tuturuuu\/utils\/workspace-helper/u.test(code)) {
        if (/\bgetWorkspace\(\s*[\w.]+\s*\)/u.test(code)) {
          violations.push(`${rel}: actorless getWorkspace() call`);
        }
        for (const match of code.matchAll(
          /\bgetPermissions\(\s*\{([\s\S]*?)\}\s*\)/gu
        )) {
          if (!/\buser\b/u.test(match[1] ?? '')) {
            violations.push(`${rel}: actorless getPermissions() call`);
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('enforces guardWorkspaceApiCsrf on /api/* in proxy.ts', () => {
    const proxySource = readFileSync(join(SRC_ROOT, 'proxy.ts'), 'utf8');
    expect(proxySource).toContain('guardWorkspaceApiCsrf');
    expect(proxySource).toContain('getSatelliteAppSessionUserFromRequest');
    expect(proxySource).not.toContain('@tuturuuu/utils/user-helper');
  });
});
