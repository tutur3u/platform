// Installs Lumen's packages and builds the programs of this check: bun build.ts OUTPUT
import { copyFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const output = resolve(process.argv[2] ?? '');
if (!process.argv[2]) throw new Error('usage: bun build.ts OUTPUT');
const lumen = resolve(import.meta.dir, '../../../apps/lumen/app');
function bun(cwd: string, ...args: string[]) {
  const { exitCode } = Bun.spawnSync([process.execPath, ...args], {
    cwd,
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  if (exitCode !== 0) throw new Error(`${args[0]} ended with ${exitCode}`);
}
bun(lumen, 'install', '--frozen-lockfile', '--ignore-scripts', '--no-progress');
// They import Lumen's own files, so they are built from a folder inside it.
mkdirSync(join(lumen, 'check'), { recursive: true });
for (const kind of ['plain', 'app']) {
  mkdirSync(join(output, kind), { recursive: true });
  copyFileSync(
    join(import.meta.dir, `${kind}.ts`),
    join(lumen, 'check', `${kind}.ts`)
  );
  const file = join(output, kind, 'lumen-check.exe');
  bun(lumen, 'build', '--compile', `check/${kind}.ts`, '--outfile', file);
}
for (const role of ['other', 'real'])
  bun(
    import.meta.dir,
    'build',
    '--compile',
    'stand-in.ts',
    '--define',
    `ROLE="${role}"`,
    '--outfile',
    join(output, `${role}.exe`)
  );
