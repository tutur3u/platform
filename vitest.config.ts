import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Paused runtimes must also stay excluded when invoking Vitest directly.
const apps = readdirSync(new URL('./apps', import.meta.url), {
  withFileTypes: true,
})
  .filter(
    (entry) =>
      entry.isDirectory() && !['backend', 'tanstack-web'].includes(entry.name)
  )
  .filter((entry) => {
    // The package test script runs roadmap's pulse Vitest files.
    // Root discovery keeps the app out of the project list.
    if (entry.name === 'roadmap') return false;

    const directory = new URL(`./apps/${entry.name}/`, import.meta.url);
    const files = readdirSync(directory);
    if (files.some((file) => /^vitest\.config\.[cm]?[jt]s$/.test(file)))
      return true;

    // A directory project falls back to its Vite config. That can start a
    // Worker even if a root test filter names a different workspace.
    const manifest = new URL('package.json', directory);
    if (!existsSync(manifest)) return true;
    const script = JSON.parse(readFileSync(manifest, 'utf8')).scripts?.test;
    return !/^(?:node --test|bun test)(?:$|\s)/.test(script ?? '');
  })
  .map((entry) => `apps/${entry.name}`);

export default defineConfig({
  test: {
    projects: [
      'packages/*',
      '!packages/worlds',
      ...apps,
      'apps/web/e2e/fixtures/vitest.config.ts',
    ],
  },
});
