import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = existsSync(resolve(process.cwd(), 'packages/ui/package.json'))
  ? process.cwd()
  : resolve(process.cwd(), '../..');

function layoutFiles(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) return [];
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) return layoutFiles(path);
    return entry.name === 'layout.tsx' ? [path] : [];
  });
}

describe('toast mounting', () => {
  it('mounts exactly one Sonner Toaster in each web app root layout', () => {
    const inactive = new Set(['tanstack-web', 'backend', 'mobile']);
    const appsDir = resolve(repoRoot, 'apps');
    const offenders: string[] = [];

    for (const app of readdirSync(appsDir)) {
      if (inactive.has(app)) continue;
      const rootLayout = resolve(appsDir, app, 'src/app/[locale]/layout.tsx');
      if (!existsSync(rootLayout)) continue;

      const source = readFileSync(rootLayout, 'utf8');
      const mounts = source.match(/<Toaster\b/gu)?.length ?? 0;
      if (mounts > 0 && !source.includes("'@tuturuuu/ui/sonner'")) {
        offenders.push(`${app}: Toaster is not the shared Sonner one`);
      }
      if (mounts > 1) offenders.push(`${app}: ${mounts} Toaster mounts`);
    }

    for (const file of layoutFiles(appsDir)) {
      const path = relative(repoRoot, file);
      if ([...inactive].some((app) => path.startsWith(`apps/${app}/`))) {
        continue;
      }
      if (readFileSync(file, 'utf8').includes("'@tuturuuu/ui/toaster'")) {
        offenders.push(`${path}: mounts the legacy Radix Toaster`);
      }
    }

    expect(offenders).toEqual([]);
  });
});
