import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Release jobs restore the pinned public tree before numbering or signing.
// A normal checkout carries just its identity fixtures for contract tests.
const app = join(import.meta.dirname, '../../apps/desktop/app');
const builder = JSON.parse(
  readFileSync(join(app, 'packaging/electron-builder.json'), 'utf8')
);
const fixtures = builder.appId === 'com.tuturuuu.desktop.nightly';
if (!fixtures && builder.appId !== 'com.tuturuuu.desktop')
  throw new Error('Unexpected desktop channel');

export function stableInput(file) {
  if (!fixtures) return join(app, file);
  return join(
    import.meta.dirname,
    'stable-inputs',
    file === 'package.json' ? 'package-pin.json' : file
  );
}
