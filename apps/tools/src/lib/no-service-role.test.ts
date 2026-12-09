// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');
const FORBIDDEN =
  /SUPABASE_SECRET_KEY|SERVICE_ROLE|service[_-]?role|createAdminClient/i;
const SKIP = new Set(['node_modules', 'dist', '.next', '.void', 'messages']);

export function findServiceRoleUse(source: string) {
  return FORBIDDEN.test(source);
}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name)) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx|mts|mjs|js|json|jsonc|toml)$/.test(name) ? [path] : [];
  });
}

describe('tools holds no service-role access', () => {
  it('has no service-role key or admin client in source or config', () => {
    const offenders = files(root).filter(
      (path) =>
        path !== __filename && findServiceRoleUse(readFileSync(path, 'utf8'))
    );
    expect(offenders.map((path) => path.slice(root.length + 1))).toEqual([]);
  });

  it('declares no service-role secret in the Worker release profile', () => {
    const profile = JSON.parse(
      readFileSync(
        resolve(root, '../../scripts/ci/wave1-native-profiles.json'),
        'utf8'
      )
    ) as { apps: { tools: Record<string, unknown> } };
    const entry = profile.apps.tools;
    expect(JSON.stringify(entry)).toContain('requiredSecretNames');
    expect(findServiceRoleUse(JSON.stringify(entry))).toBe(false);
  });

  it('the profile check flags a service-role name added to the tools entry', () => {
    const entry = {
      secrets: ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SECRET_KEY'],
      releaseRecipe: { requiredSecretNames: ['SUPABASE_SERVICE_ROLE_KEY'] },
    };
    expect(findServiceRoleUse(JSON.stringify(entry))).toBe(true);
  });

  it.each([
    'env.SUPABASE_SECRET_KEY',
    'const key = process.env.SUPABASE_SERVICE_ROLE_KEY',
    "import { createAdminClient } from '@tuturuuu/supabase/next/server'",
    'const role = "service_role"',
  ])('the scanner flags %s', (source) => {
    expect(findServiceRoleUse(source)).toBe(true);
  });

  it('the scanner accepts the publishable key', () => {
    expect(findServiceRoleUse('env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY')).toBe(
      false
    );
  });
});
