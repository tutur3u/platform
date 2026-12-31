// Materialize the Canary build in an empty directory, leaving Stable untouched.
import { cpSync, globSync, mkdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

export const sharedInputs = [
  'packages/worlds/src/edufest-hall.ts',
  'packages/worlds/src/runtime.ts',
  'packages/worlds/src/sections.ts',
  'packages/utils/src/app-mounts.ts',
  'packages/ui/src/components/ui/custom/satellite-workspace-section.tsx',
  'apps/lumen/app/src/find/match.ts',
  'apps/lumen/app/src/domain/words.ts',
  'apps/lumen/app/src/domain/unicode.ts',
];
export const pagePattern = 'apps/*/src/app/**/page.*';

export function prepare(destination) {
  const root = realpathSync(resolve(import.meta.dirname, '../..'));
  const folder = join(
    realpathSync(dirname(resolve(destination))),
    basename(resolve(destination))
  );
  if (folder === root || folder.startsWith(root + sep)) {
    throw new Error('Use an empty location outside the checkout');
  }
  mkdirSync(folder, { mode: 0o700 });
  const copy = (source, target) => {
    cpSync(join(root, source), join(folder, target), {
      recursive: true,
      force: false,
      errorOnExist: true,
      filter: (file) =>
        !['node_modules', 'dist', '.git'].includes(basename(file)),
    });
  };
  copy('apps/desktop/app', 'apps/desktop/app');
  // The desktop tests compare real web routes and shared implementations.
  for (const file of sharedInputs) copy(file, file);
  for (const page of globSync(pagePattern, { cwd: root })) {
    copy(page, page);
  }
  copy('scripts/desktop-canary/template', 'scripts');
  for (const file of [
    'ci.mjs',
    'ci-pin.mjs',
    'licences.mjs',
    'shown.mjs',
    'engine-notices.txt.br',
    'driver/bundle.mjs',
    'driver/release.mjs',
    'verify/contents.mjs',
    'verify/electron-files.txt',
  ]) {
    const path = 'scripts/desktop-canary/' + file;
    copy(path, path);
  }
  copy('scripts/desktop-canary/history', 'news-history');
  copy('scripts/desktop-deployment', 'scripts/desktop-deployment');
  copy('scripts/safe-fs.js', 'scripts/safe-fs.js');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.argv.length !== 3)
    throw new Error('Expected one new output folder');
  prepare(process.argv[2]);
}
